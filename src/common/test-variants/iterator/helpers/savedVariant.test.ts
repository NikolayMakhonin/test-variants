import { describe, expect, it, vi } from 'vitest'
import { getVariantByIndexes } from '../../-test/helpers/getVariantByIndexes'
import type { TestVariantsTemplates } from '../types'
import { findSavedVariant, getArgNamesNotFoundAgain } from './savedVariant'
import { restrictTemplateArgs } from './template'

type Args = Record<string, unknown>
type Templates = TestVariantsTemplates<Args>
type Options = Parameters<typeof findSavedVariant>[2]

/** Two objects of this class are the same only by equalItems, never by their content */
class Item {
  readonly id: number
  constructor(id: number) {
    this.id = id
  }
}

function equalItems(a: Item, b: Item): boolean {
  return a.id === b.id
}

describe('findSavedVariant', () => {
  /** `expected` are the indexes of the variant, or null if there is none */
  function test(
    templates: Templates,
    savedArgs: Args,
    expected: number[] | null,
    options?: Options,
  ): void {
    const variant = findSavedVariant(templates, savedArgs, options ?? {})
    expect(variant?.indexes ?? null).toEqual(expected)
  }

  it('base', () => {
    test({}, {}, [])
    test({ a: [] }, {}, null)
    test({ a: [] }, { a: 1 }, null)
    test({ a: [1] }, { a: 1 }, [0])
    test({ a: [1, 2] }, { a: 2 }, [1])
    test({ a: [1, 2] }, { a: 3 }, null)
    test({ a: [1, 2], b: [1, 2] }, { a: 2, b: 1 }, [1, 0])
    test({ a: [1, 2], b: [1, 2] }, { a: 2, b: 3 }, null)
  })

  it('a template function gives the values for the args before its own one', () => {
    const templates: Templates = {
      a: [1, 2],
      b: args => {
        expect(Object.keys(args)).toEqual(['a'])
        const a = args.a as number
        return [{ id: a }, { id: a + 1 }]
      },
    }
    test(templates, { a: 1, b: { id: 1 } }, [0, 0])
    test(templates, { a: 2, b: { id: 3 } }, [1, 1])
    // The template gives this value of b only for a=2
    test(templates, { a: 1, b: { id: 3 } }, null)
  })

  it('a missing arg gets undefined if its template gives it, and otherwise the first value', () => {
    test({ a: [1, 2] }, {}, [0])
    test({ a: [1, 2] }, { a: undefined }, [0])
    test({ a: [1, 2], b: [3, 4] }, { a: 2 }, [1, 0])
    test({ a: [1, 2], b: [3, 4] }, { b: 4 }, [0, 1])
    test({ a: [1, 2], b: [3, undefined] }, { a: 2 }, [1, 1])
    test({ a: [1, 2], b: [3, 4] }, { b: 5 }, null)
    // The function gets the first value of a
    test({ a: [1, 2], b: ({ a }) => (a === 1 ? [3] : [4]) }, { b: 3 }, [0, 0])
    test({ a: [1, 2], b: ({ a }) => (a === 1 ? [3] : [4]) }, { b: 4 }, null)
    test({ a: [1, 2], b: ({ a }) => (a === 1 ? [] : [3]) }, { a: 1 }, null)
    // Each object inherits this name from Object.prototype
    test({ a: [1], constructor: [2, 3] }, { a: 1 }, [0, 0])
  })

  it('gives the values of the templates in place of equal ones, and the seed as it is saved, if there is one', () => {
    const values = [{ id: 1 }, { id: 2 }]
    const templates = { a: values, b: [3, undefined] }
    expect(
      findSavedVariant<Args>(templates, { a: { id: 1 }, b: 3 }, {}),
    ).toStrictEqual({ args: { a: values[0], b: 3 }, indexes: [0, 0] })

    const variant = findSavedVariant<Args>(
      templates,
      { a: { id: 2 }, seed: null },
      {},
    )
    expect(variant).toStrictEqual({
      args: { a: values[1], b: undefined, seed: null },
      indexes: [1, 1],
    })
    expect(variant?.args.a).toBe(values[1])
  })

  it('finds an object of a class only as itself or by equals, which never gets undefined', () => {
    const item = new Item(1)
    test({ a: [item] }, { a: item }, [0])
    test({ a: [item] }, { a: new Item(1) }, null)
    // As a saved file gives it
    test({ a: [item] }, { a: { id: 1 } }, null)

    const equals = vi.fn(equalItems)
    test({ a: [item, undefined] }, { a: undefined }, [1], { equals })
    expect(equals).not.toHaveBeenCalled()
    test({ a: [item, undefined] }, { a: { id: 1 } }, [0], { equals })
  })

  it('extendTemplates: a value that the template lacks stays as it is saved, and its index comes after the others', () => {
    const options = { extendTemplates: true }
    test({ a: [1, 2] }, { a: 2 }, [1], options)
    test({ a: [1, 2] }, { a: 3 }, [2], options)
    test({ a: [], b: [1] }, { a: 3, b: 1 }, [0, 0], options)
    // Without a saved value, only the template can give one
    test({ a: [1, 2] }, {}, [0], options)
    test({ a: [] }, {}, null, options)

    // The function gets the saved value too
    const templates: Templates = {
      a: [1, 2],
      b: ({ a }) => [(a as number) * 10],
    }
    test(templates, { a: 3, b: 30 }, [2, 0], options)
    test(templates, { a: 3, b: 5 }, [2, 1], options)

    const saved = { id: 1 }
    const variant = findSavedVariant<Args>(
      { a: [new Item(1)] },
      { a: saved },
      options,
    )
    expect(variant?.args.a).toBe(saved)
    test({ a: [new Item(1)] }, { a: saved }, [0], {
      ...options,
      equals: equalItems,
    })
  })
})

describe('getArgNamesNotFoundAgain', () => {
  /** The variant that fails has the values with these indexes */
  function test(
    templatesOfUser: Templates,
    indexes: number[],
    savedArgs: Args,
    expected: string[],
    options?: Options,
  ): void {
    const templates = restrictTemplateArgs(templatesOfUser)
    const failedVariant = getVariantByIndexes(templates, indexes)
    expect(
      getArgNamesNotFoundAgain(
        templates,
        failedVariant,
        savedArgs,
        options ?? {},
      ),
    ).toEqual(expected)
  }

  it('base', () => {
    test({}, [], {}, [])
    test({ a: [1] }, [0], { a: 1 }, [])
    test({ a: [1] }, [0], { a: 2 }, ['a'])
    test({ a: [1, 2] }, [1], { a: 2 }, [])
    test({ a: [1, 2] }, [1], { a: 1 }, ['a'])
    test({ a: [1, 2], b: [1, 2] }, [1, 1], { a: 2, b: 2 }, [])
    test({ a: [1, 2], b: [1, 2] }, [1, 1], { a: 2, b: 1 }, ['b'])
    test({ a: [1, 2], b: [1, 2] }, [1, 1], { b: 3 }, ['a', 'b'])
  })

  it('values that a store changes', () => {
    const limits = [null, 10, Infinity]
    test({ a: limits }, [0], { a: null }, [])
    test({ a: limits }, [2], { a: null }, ['a'])
    test({ a: [[null], [undefined]] }, [1], { a: [null] }, ['a'])
    test({ a: [-0, 0] }, [0], { a: 0 }, ['a'])
  })

  it('a missing arg: a later run takes undefined if the template gives it, and otherwise the first value', () => {
    function func(): void {}
    test({ a: [func, 1] }, [0], {}, [])
    test({ a: [1, func] }, [1], {}, ['a'])
    test({ a: [func, undefined] }, [0], {}, ['a'])
    test({ a: [func, undefined] }, [1], {}, [])
  })

  it('a list that has a value twice', () => {
    test({ a: [1, 1] }, [1], { a: 1 }, [])
    test({ a: [{ id: 1 }, { id: 1 }] }, [1], { a: { id: 1 } }, [])
  })

  it('objects of a class: only equals finds them, and it has to tell them apart', () => {
    const a = [new Item(1), new Item(2)]
    test({ a }, [1], { a: a[1] }, [])
    test({ a }, [1], { a: { id: 2 } }, ['a'])
    test({ a }, [1], { a: { id: 2 } }, [], { equals: equalItems })
    test({ a }, [1], { a: { id: 2 } }, ['a'], { equals: () => true })
  })

  it('a template function: gets the args of the failed variant before its own one, and can make new objects at each call', () => {
    const templates: Templates = {
      a: [1, 2],
      b: args => {
        expect(Object.keys(args)).toEqual(['a'])
        return [new Item(args.a as number), new Item(3)]
      },
      c: ({ b }) => [(b as Item).id, 5],
    }
    const options = { equals: equalItems }
    test(templates, [1, 0, 0], { a: 2, b: { id: 2 }, c: 2 }, [], options)
    // Only the arg that is not found counts, and not those whose lists depend on it
    test(templates, [1, 0, 0], { a: 1, b: { id: 2 }, c: 2 }, ['a'], options)
    test(templates, [1, 0, 0], { a: 2, b: { id: 2 }, c: 2 }, ['b'])
  })

  it('extendTemplates: a value that the template lacks is found if it is the failed one', () => {
    const options = { extendTemplates: true }
    // At each call, the function gives another value. The first call gives that of the failed variant
    function createTemplates(): Templates {
      let count = 0
      return {
        a: () => {
          count++
          return [count]
        },
      }
    }
    test(createTemplates(), [0], { a: 1 }, ['a'])
    test(createTemplates(), [0], { a: 1 }, [], options)
    test(createTemplates(), [0], { a: 5 }, ['a'], options)

    // A later run would test the plain object, not the one of the class
    test({ a: [new Item(1)] }, [0], { a: { id: 1 } }, ['a'], options)
  })

  it('the seed: a later run takes it as it is saved', () => {
    function testSeed(
      seed: unknown,
      savedSeed: unknown,
      expected: string[],
      options?: Options,
    ): void {
      const args: Args = { a: 1, seed }
      const savedArgs: Args = { a: 1, seed: savedSeed }
      expect(
        getArgNamesNotFoundAgain(
          { a: [1] },
          { args, indexes: [0] },
          savedArgs,
          options ?? {},
        ),
      ).toEqual(expected)
    }

    testSeed(undefined, undefined, [])
    testSeed(1, 1, [])
    testSeed(1, 2, ['seed'])
    testSeed(NaN, null, ['seed'])
    testSeed({ id: 1 }, { id: 1 }, [])
    testSeed(new Item(1), { id: 1 }, ['seed'])
    testSeed(new Item(1), { id: 1 }, [], { equals: equalItems })
  })
})
