import { describe, expect, it } from 'vitest'
import type { TestVariantsTemplates } from '../types'
import { getArgNamesWithoutTemplate, restrictTemplateArgs } from './template'

type Args = Record<string, unknown>

describe('restrictTemplateArgs', () => {
  /** Calls the function that the restricted templates have for the arg with this name */
  function getValues(
    templates: TestVariantsTemplates<Args>,
    name: string,
    args: Args,
  ): readonly unknown[] {
    const template = restrictTemplateArgs(templates)[name]
    if (typeof template !== 'function') {
      throw new Error(`the template of ${name} is no function`)
    }
    return template(args)
  }

  it('an array stays the same one, and the templates of the user do not change', () => {
    const a = [1]
    function b(): number[] {
      return [2]
    }
    const templates: TestVariantsTemplates<Args> = { a, b }
    const templatesRestricted = restrictTemplateArgs(templates)
    expect(Object.keys(templatesRestricted)).toEqual(['a', 'b'])
    expect(templatesRestricted.a).toBe(a)
    expect(templates.a).toBe(a)
    expect(templates.b).toBe(b)
  })

  it('a function gets a new object at each call, with the args before its own one alone', () => {
    const got: Args[] = []
    function addArgs(args: Args): unknown[] {
      got.push(args)
      return []
    }
    const templates = { a: addArgs, b: [2], c: addArgs, d: [4] }
    const args = { a: 1, b: undefined, c: 3, d: 4 }

    getValues(templates, 'a', args)
    expect(got.splice(0).map(Object.entries)).toEqual([[]])

    getValues(templates, 'c', args)
    getValues(templates, 'c', args)
    expect(got.map(Object.entries)).toEqual(
      Array(2).fill([
        ['a', 1],
        ['b', undefined],
      ]),
    )
    expect(got[0]).not.toBe(got[1])
  })

  it('a read of the own arg of the function or of a later one throws, also if Object.prototype has the name', () => {
    function readArg(name: string): readonly unknown[] {
      return getValues(
        { a: [1], b: args => [args[name]], c: [3], constructor: [4] },
        'b',
        { a: 1, b: 2, c: 3, constructor: 4 },
      )
    }

    expect(readArg('a')).toEqual([1])
    for (const name of ['b', 'c', 'constructor']) {
      expect(() => readArg(name)).toThrow(
        `[test-variants] the template of b reads the arg ${name}, which does not stand before b in the templates, so it has no value yet`,
      )
    }
    // No arg has this name
    expect(readArg('d')).toEqual([undefined])
  })
})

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
