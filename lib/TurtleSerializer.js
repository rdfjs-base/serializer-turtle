import rdf from '@rdfjs/data-model'
import PrefixMap from '@rdfjs/prefix-map'
import Tree from '@rdfjs/tree'
import * as ns from './namespaces.js'
import termCompare from './termCompare.js'
import TermSerializer from './TermSerializer.js'
import { activeNamespaces } from './utils.js'

function loop ({ each, filter, items, join }) {
  let first = true

  for (const item of items) {
    if (filter && !filter(item)) {
      continue
    }

    if (!first) {
      join()
    }

    each(item)

    first = false
  }
}

function isCollection (objectNode) {
  if (!objectNode.items) {
    return true
  }

  return objectNode.items.every(node => {
    return node.term.termType === 'BlankNode' &&
      node.refs.length === 1 &&
      node.quads.length === 2 &&
      node.predicates.has(ns.rdf.first) &&
      node.predicates.has(ns.rdf.rest)
  })
}

class TurtleSerializer {
  constructor (quads, { baseIRI, output = [], prefixes } = {}) {
    this.baseIRI = baseIRI
    this.output = output
    this.prefixes = new PrefixMap(prefixes, { factory: rdf })
    this.tree = new Tree(quads)

    this.termSerializer = new TermSerializer({
      baseIRI: this.baseIRI,
      prefixes: this.prefixes
    })
  }

  serialize () {
    this.state = {}

    this.serializeBase()
    this.serializePrefixes()

    if (this.state.serializedBase || this.state.serializedPrefixes) {
      this.output.push('\n')
    }

    loop({
      items: [...this.tree.subjects.values()].sort((a, b) => termCompare(a, b)),
      each: subject => this.serializeSubject(subject),
      filter: subject => subject.term.termType !== 'BlankNode' || subject.isListValue || subject.refs.length !== 1,
      join: () => this.output.push('\n')
    })

    return this.output
  }

  serializeBase () {
    if (!this.baseIRI) {
      return
    }

    this.state.serializedBase = true

    this.output.push(`@base <${this.termSerializer.baseIRI}>.\n`)
  }

  serializeList (objectNode) {
    if (!objectNode.items) {
      return this.output.push('()')
    }

    this.output.push('(')

    loop({
      items: objectNode.items,
      each: node => this.output.push(this.toNT(node.item.term)),
      join: () => this.output.push(' ')
    })

    this.output.push(')')
  }

  serializeObject (objectNode, { isList, level, multiple }) {
    if (isList && objectNode.refs.length === 1 && isCollection(objectNode)) {
      return this.serializeList(objectNode, { level })
    }

    if (objectNode.term.termType === 'BlankNode' && objectNode.refs.length === 1 && !objectNode.isListValue) {
      if (objectNode.quads.length === 0) {
        return this.output.push('[]')
      }

      if (multiple) {
        this.output.push(' ')
      }

      this.output.push('[')

      const multiline = this.serializeProperties(objectNode, { level: level + 2 })

      return this.output.push(multiline ? `\n${this.spaces(level + 1)}]` : ' ]')
    }

    if (multiple) {
      this.output.push(`\n${this.spaces(level + 1)}`)
    }

    this.output.push(`${this.toNT(objectNode.term)}`)
  }

  serializeObjects (predicate, { level }) {
    if (predicate.objects.size === 1) {
      this.output.push(' ')

      const objectNode = [...predicate.objects.values()][0]
      const isList = predicate.lists.has(objectNode.term)

      this.serializeObject(objectNode, { isList, level })
    } else {
      loop({
        items: [...predicate.objects.values()].sort((a, b) => termCompare(a, b)),
        each: objectNode => {
          const isList = predicate.lists.has(objectNode.term)

          this.serializeObject(objectNode, { isList, level, multiple: true })
        },
        join: () => this.output.push(',')
      })
    }
  }

  serializePredicate (predicate, { level }) {
    this.output.push(this.spaces(level, 1) + this.toNT(predicate.term))

    this.serializeObjects(predicate, { level })
  }

  serializePredicates (predicates, { level }) {
    loop({
      items: predicates.sort((a, b) => termCompare(a, b)),
      each: predicate => this.serializePredicate(predicate, { level }),
      join: () => this.output.push(';\n')
    })
  }

  serializePrefixes () {
    const active = activeNamespaces(this.tree, this.prefixes)

    if (active.size === 0) {
      return
    }

    this.state.serializedPrefixes = true

    for (const prefix of [...active].sort()) {
      this.output.push(`@prefix ${prefix}: <${this.prefixes.get(prefix).value}>.\n`)
    }
  }

  serializeProperties (node, { level }) {
    const predicates = [...node.predicates.values()].filter(predicate => !predicate.isType)

    this.serializeTypes(node)

    if (predicates.length === 0) {
      return false
    }

    this.output.push(node.type ? ';\n' : '\n')

    this.serializePredicates(predicates, { level })

    return true
  }

  serializeSubject (node, { level = 0 } = {}) {
    const unlabeledBlankNode = node.term.termType === 'BlankNode' && node.refs.length <= 1 && !node.isListValue

    if (unlabeledBlankNode) {
      this.output.push('[')
    } else {
      this.output.push(this.toNT(node.term))
    }

    const multiline = this.serializeProperties(node, { level: level + 1 })

    if (unlabeledBlankNode) {
      this.output.push(multiline ? '\n]' : ' ]')
    }

    this.output.push('.\n')
  }

  serializeTypes (node) {
    if (!node.type) {
      return
    }

    this.output.push(' a ')

    loop({
      items: [...node.type.objects.values()].sort((a, b) => termCompare(a, b)),
      each: type => this.output.push((this.toNT(type.term))),
      join: () => this.output.push(', ')
    })
  }

  spaces (level) {
    return ' '.repeat(level * 2)
  }

  toNT (term) {
    return this.termSerializer.serialize(term)
  }

  static serialize (quads, { baseIRI, output, prefixes } = {}) {
    return new TurtleSerializer(quads, { baseIRI, output, prefixes }).serialize()
  }
}

export default TurtleSerializer
