// Draws the board as SVG and turns dragging into plans.

import { canPlan, same, SIZE, type Color, type Piece, type Square, type State } from './rules'

export interface BoardView {
  readonly state: State
  /** The color of the player, or null for somebody who only watches. */
  readonly color: Color | null
  /** Nobody can drag pieces here. */
  readonly locked?: boolean
  readonly freezeTurns: number
  /** The plan to show for a piece, or null. */
  readonly planOf: (piece: Piece) => Square | null
}

const SVG = 'http://www.w3.org/2000/svg'
const SNOWFLAKE = [0, 60, 120, 180, 240, 300]
  .map(angle => `<path transform="rotate(${angle})" d="M0 0V-.45M0 -.27L-.12 -.39M0 -.27L.12 -.39"/>`).join('')

function add<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attributes: Record<string, string | number> = {}) {
  const element = document.createElementNS(SVG, tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value))
  parent.append(element)
  return element
}

const imageOf = (piece: Piece) => `pieces/${piece.color[0]}${piece.type}.svg`

export class Board {
  readonly #svg: SVGSVGElement
  readonly #target: SVGRectElement
  readonly #pieces: SVGGElement
  readonly #arrows: SVGGElement
  readonly #shown = new Map<string, { group: SVGGElement, image: SVGImageElement, frost: SVGGElement }>()
  readonly #onPlan: (piece: string, to: Square | null) => void
  #view: BoardView | null = null
  #drag: { pointer: number, piece: string, ghost: SVGImageElement, to: Square | null } | null = null

  constructor(container: Element, onPlan: (piece: string, to: Square | null) => void) {
    this.#onPlan = onPlan
    this.#svg = add(container, 'svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'board', role: 'img', 'aria-label': 'Chess board' })
    for (let x = 0; x < SIZE; x++) {
      for (let y = 0; y < SIZE; y++) add(this.#svg, 'rect', { x, y, width: 1, height: 1, class: (x + y) % 2 ? 'dark' : 'light' })
    }
    this.#target = add(this.#svg, 'rect', { width: 1, height: 1, class: 'target', visibility: 'hidden' })
    this.#pieces = add(this.#svg, 'g')
    this.#arrows = add(this.#svg, 'g', { class: 'arrows' })
    this.#svg.addEventListener('pointerdown', event => this.#dragStart(event))
    this.#svg.addEventListener('pointermove', event => this.#dragMove(event))
    this.#svg.addEventListener('pointerup', event => this.#dragEnd(event, true))
    this.#svg.addEventListener('pointercancel', event => this.#dragEnd(event, false))
  }

  show(view: BoardView): void {
    this.#view = view
    const { state, freezeTurns, planOf } = view
    for (const [id, { group }] of this.#shown) {
      if (state.pieces.some(piece => piece.id === id)) continue
      this.#shown.delete(id)
      group.classList.add('captured')
      setTimeout(() => group.remove(), 300)
    }
    this.#arrows.replaceChildren()
    for (const piece of state.pieces) {
      const [x, y] = this.#place(piece.at)
      let shown = this.#shown.get(piece.id)
      if (!shown) {
        const group = add(this.#pieces, 'g', { class: 'piece', 'data-id': piece.id })
        const image = add(group, 'image', { x: 0.04, y: 0.04, width: 0.92, height: 0.92 })
        const frost = add(add(group, 'g', { transform: 'translate(.75 .27)' }), 'g', { class: 'frost' })
        frost.innerHTML = `<g class="edge">${SNOWFLAKE}</g>${SNOWFLAKE}`
        this.#shown.set(piece.id, shown = { group, image, frost })
      }
      shown.group.style.transform = `translate(${x}px, ${y}px)`
      if (shown.image.getAttribute('href') !== imageOf(piece)) shown.image.setAttribute('href', imageOf(piece))
      const frozenTurns = piece.movableFrom - state.turn - 1
      shown.frost.style.transform = `scale(${frozenTurns > 0 ? 0.2 + 0.35 * frozenTurns / freezeTurns : 0})`

      const plan = planOf(piece)
      if (plan) this.#arrow([x, y], this.#place(plan), piece.color)
    }
  }

  /** Column and row on the screen, with the own color at the bottom, or white for watchers. Also the way back. */
  #place([col, row]: Square): Square {
    return this.#view!.color !== 'black' ? [col, SIZE - 1 - row] : [SIZE - 1 - col, row]
  }

  #arrow(from: Square, to: Square, color: Color): void {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
    const length = Math.hypot(dx, dy)
    add(this.#arrows, 'path', {
      class: color,
      transform: `translate(${from[0] + 0.5} ${from[1] + 0.5}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI})`,
      d: `M.15 -.05H${length - 0.25}V-.17L${length} 0L${length - 0.25} .17V.05H.15Z`
    })
  }

  #position(event: PointerEvent): Square {
    const box = this.#svg.getBoundingClientRect()
    return [(event.clientX - box.left) / box.width * SIZE, (event.clientY - box.top) / box.height * SIZE]
  }

  #squareAt([x, y]: Square): Square | null {
    const [col, row] = [Math.floor(x), Math.floor(y)]
    return col >= 0 && col < SIZE && row >= 0 && row < SIZE ? this.#place([col, row]) : null
  }

  #dragStart(event: PointerEvent): void {
    if (this.#drag || !this.#view || this.#view.locked || this.#view.state.result) return
    const square = this.#squareAt(this.#position(event))
    const piece = square && this.#view.state.pieces.find(piece => same(piece.at, square))
    if (!piece || piece.color !== this.#view.color) return
    event.preventDefault()
    this.#svg.setPointerCapture(event.pointerId)
    // On a touch screen, the finger covers the piece, so it is drawn larger.
    const size = event.pointerType === 'mouse' ? 1 : 1.8
    const ghost = add(this.#svg, 'image', { width: size, height: size, href: imageOf(piece), class: 'ghost' })
    this.#drag = { pointer: event.pointerId, piece: piece.id, ghost, to: null }
    this.#dragMove(event)
  }

  #dragMove(event: PointerEvent): void {
    if (this.#drag?.pointer !== event.pointerId) return
    const position = this.#position(event)
    const { ghost } = this.#drag
    const size = ghost.width.baseVal.value
    ghost.setAttribute('x', String(position[0] - size / 2))
    ghost.setAttribute('y', String(position[1] - size / 2))
    const piece = this.#view!.state.pieces.find(piece => piece.id === this.#drag!.piece)
    const square = this.#squareAt(position)
    this.#drag.to = piece && square && (same(square, piece.at) || canPlan(piece, square)) ? square : null
    this.#target.setAttribute('visibility', this.#drag.to ? 'visible' : 'hidden')
    if (this.#drag.to) {
      const [x, y] = this.#place(this.#drag.to)
      this.#target.setAttribute('x', String(x))
      this.#target.setAttribute('y', String(y))
    }
  }

  #dragEnd(event: PointerEvent, drop: boolean): void {
    if (this.#drag?.pointer !== event.pointerId) return
    this.#dragMove(event)
    const { piece: id, ghost, to } = this.#drag
    ghost.remove()
    this.#target.setAttribute('visibility', 'hidden')
    this.#drag = null
    const piece = this.#view!.state.pieces.find(piece => piece.id === id)
    if (drop && piece && to) this.#onPlan(id, same(to, piece.at) ? null : to)
  }
}
