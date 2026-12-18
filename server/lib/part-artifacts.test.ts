import { describe, expect, it } from 'vitest'
import { artifactKey, jsonBytes, workspacePrefix, partPrefix } from './part-artifacts'

describe('artifact keys', () => {
  it('nests every artifact under its part, so a part is one prefix', () => {
    expect(partPrefix('o1', 'p1')).toBe('orgs/o1/parts/p1/')
    expect(workspacePrefix('o1')).toBe('orgs/o1/')
    expect(artifactKey('o1', 'p1', 'report')).toContain(partPrefix('o1', 'p1'))
  })

  it('gives the fixed-name kinds a stable key', () => {
    expect(artifactKey('o1', 'p1', 'report')).toBe('orgs/o1/parts/p1/report.json')
    expect(artifactKey('o1', 'p1', 'machining-time')).toBe('orgs/o1/parts/p1/machining-time.json')
    expect(artifactKey('o1', 'p1', 'thumbnail')).toBe('orgs/o1/parts/p1/thumbnail.png')
    expect(artifactKey('o1', 'p1', 'glb')).toBe('orgs/o1/parts/p1/mesh.glb')
    expect(artifactKey('o1', 'p1', 'stl')).toBe('orgs/o1/parts/p1/mesh.stl')
  })

  it('keeps the uploaded filename for source CAD, sanitized', () => {
    expect(artifactKey('o1', 'p1', 'source', 'bracket v2.step')).toBe(
      'orgs/o1/parts/p1/source/bracket_v2.step',
    )
  })

  it('strips any path from a source filename, so a key cannot climb out of the part', () => {
    expect(artifactKey('o1', 'p1', 'source', '../../etc/passwd')).toBe(
      'orgs/o1/parts/p1/source/passwd',
    )
  })

  it('falls back to a name when a source upload had none', () => {
    expect(artifactKey('o1', 'p1', 'source')).toBe('orgs/o1/parts/p1/source/part')
  })
})

describe('jsonBytes', () => {
  it('encodes a value as the bytes a *.json artifact stores', () => {
    expect(new TextDecoder().decode(jsonBytes({ a: 1 }))).toBe('{"a":1}')
  })
})
