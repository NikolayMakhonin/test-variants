import { describe, expect, it } from 'vitest'
import type { Equals } from '../../types'
import type { TestVariantsTemplates } from '../types'
import { extendTemplates, getArgNamesWithoutTemplate } from './template'

type Args = Record<string, unknown>

describe('getArgNamesWithoutTemplate', () => {
  it('base', () => {
    function test(names: string[], args: Args, expected: string[]): void {
      const templates = Object.fromEntries(names.map(o => [o, []]))
      expect(getArgNamesWithoutTemplate(templates, args)).toEqual(expected)
    }

    test([], {}, [])
    test([], { a: 1 }, ['a'])
    test(['a'], {}, [])
    test(['a'], { a: undefined }, [])
    test(['a', 'b'], { a: 1, b: 2 }, [])
    test(['a', 'b'], { d: 4, b: 2, c: 3 }, ['d', 'c'])
    // The seed comes from getSeed, so it never has a template
    test([], { seed: 1 }, [])
    test(['a'], { a: 1, seed: 1 }, [])
    // Each object inherits this name from Object.prototype
    test(['a'], { constructor: 1 }, ['constructor'])
    test(['constructor'], { constructor: 1 }, [])
  })
})

describe('extendTemplates', () => {
  function test(
    templates: TestVariantsTemplates<Args>,
    variants: Args[],
    expected: Record<string, unknown[]>,
    equals?: Equals,
  ): void {
    const templatesCopy = { ...templates }
    extendTemplates(templatesCopy, variants, equals)
    const values = Object.entries(templatesCopy).map(([name, template]) => [
      name,
      typeof template === 'function' ? template({}) : template,
    ])
    expect(Object.fromEntries(values)).toEqual(expected)
  }

  it('base', () => {
    const a = Object.freeze([1, 2])
    test({}, [], {})
    test({ a }, [], { a: [1, 2] })
    test({ a }, [{ a: 2 }], { a: [1, 2] })
    test({ a }, [{ a: 3 }], { a: [1, 2, 3] })
    test({ a }, [{ a: 4 }, { a: 3 }, { a: 4 }], { a: [1, 2, 4, 3] })
    test({ a: () => a }, [], { a: [1, 2] })
    test({ a: () => a }, [{ a: 4 }, { a: 2 }, { a: 4 }], { a: [1, 2, 4] })
    test({ a, b: [] }, [{ a: 1, b: 5 }], { a: [1, 2], b: [5] })
  })

  it('a function gets the args, and its values come first', () => {
    const templates: TestVariantsTemplates<{ a: number; b: number }> = {
      a: [1, 2],
      b: ({ a }) => (a === 1 ? [] : [a, a + 1]),
    }
    extendTemplates(templates, [
      { a: 1, b: 3 },
      { a: 1, b: 4 },
    ])
    const { b } = templates
    if (typeof b !== 'function') {
      throw new Error('b is no function')
    }
    expect(b({ a: 1, b: 0 })).toEqual([3, 4])
    expect(b({ a: 2, b: 0 })).toEqual([2, 3, 4])
  })

  it('a variant adds nothing for an arg that it lacks, and its seed has no template', () => {
    test({ a: [1], b: [1] }, [{ a: 2 }], { a: [1, 2], b: [1] })
    test({ a: [1] }, [{ a: undefined }], { a: [1] })
    // Each object inherits this name from Object.prototype
    test({ a: [1], constructor: [1] }, [{ a: 2 }], {
      a: [1, 2],
      constructor: [1],
    })
    test({ a: [1] }, [{ a: 2, seed: 2 }], { a: [1, 2] })
  })

  it('equals', () => {
    type Item = { id: number }
    const variants = [{ a: { id: 2 } }, { a: { id: 1 } }, { a: { id: 2 } }]
    const item = { id: 1 }
    test({ a: [item] }, variants, { a: [item, ...variants.map(o => o.a)] })
    test(
      { a: [item] },
      variants,
      { a: [item, { id: 2 }] },
      (x: Item, y: Item) => x.id === y.id,
    )
  })
})
