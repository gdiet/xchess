// The rules of xchess as pure functions. All browsers compute every turn with this
// code, so it must not depend on anything but its arguments.

export type Color = 'white' | 'black'
export type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P'
/** Column and row, 0-based. White starts on rows 0 and 1. */
export type Square = readonly [col: number, row: number]

export interface Piece {
  readonly id: string
  readonly color: Color
  /** Position in the order in which pieces move, 1 to 16. */
  readonly num: number
  readonly type: PieceType
  readonly at: Square
  /** The first turn in which the piece can move. */
  readonly movableFrom: number
  readonly plan: Square | null
  /** Stamp of the change that the plan is from, 0 at the start. */
  readonly stamp: number
}

/** What matters for how a piece moves. */
type Mover = Pick<Piece, 'color' | 'type' | 'at'>

export type Result = Color | 'draw'

export interface State {
  /** The number of turns played. */
  readonly turn: number
  readonly pieces: readonly Piece[]
  readonly result: Result | null
}

/** A new plan for a piece, or the removal of its plan. */
export interface Change {
  readonly piece: string
  /** Where the piece was when the plan was made. If it has moved since, the change is void. */
  readonly from: Square
  readonly to: Square | null
  /** Of several changes for a piece, the one with the highest stamp counts, no matter when each arrives. */
  readonly stamp: number
}

export const SIZE = 8
const BACK_ROW: readonly PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R']

export const same = (a: Square, b: Square): boolean => a[0] === b[0] && a[1] === b[1]
export const other = (color: Color): Color => color === 'white' ? 'black' : 'white'

export function initialState(): State {
  const side = (color: Color): Piece[] => {
    const [backRow, pawnRow] = color === 'white' ? [0, 1] : [SIZE - 1, SIZE - 2]
    const piece = (type: PieceType, num: number, at: Square): Piece =>
      ({ id: `${color}${num}`, color, num, type, at, movableFrom: 1, plan: null, stamp: 0 })
    return [
      ...BACK_ROW.map((type, col) => piece(type, col + 1, [col, backRow])),
      ...BACK_ROW.map((_, col) => piece('P', SIZE + col + 1, [col, pawnRow]))
    ]
  }
  return { turn: 0, pieces: [...side('white'), ...side('black')], result: null }
}

/** Whether the piece could ever move like this. Other pieces do not matter for planning. */
export function canPlan(piece: Mover, to: Square): boolean {
  if (!to.every(value => Number.isInteger(value) && value >= 0 && value < SIZE)) return false
  const cols = Math.abs(to[0] - piece.at[0])
  const rows = Math.abs(to[1] - piece.at[1])
  if (cols === 0 && rows === 0) return false
  switch (piece.type) {
    case 'K': return cols <= 1 && rows <= 1
    case 'Q': return cols === rows || cols === 0 || rows === 0
    case 'R': return cols === 0 || rows === 0
    case 'B': return cols === rows
    case 'N': return cols * rows === 2
    case 'P': {
      const [forward, startRow] = piece.color === 'white' ? [1, 1] : [-1, SIZE - 2]
      const steps = (to[1] - piece.at[1]) * forward
      return steps === 1 ? cols <= 1 : steps === 2 && cols === 0 && piece.at[1] === startRow
    }
  }
}

/** Where the piece ends up if it executes its plan now, or null if it is blocked. */
export function destination(piece: Mover, to: Square, pieceAt: (square: Square) => Mover | undefined): Square | null {
  const target = pieceAt(to)
  if (piece.type === 'P' && to[0] !== piece.at[0]) return target && target.color !== piece.color ? to : null
  if (piece.type !== 'N') {
    const step = [Math.sign(to[0] - piece.at[0]), Math.sign(to[1] - piece.at[1])] as const
    for (let at: Square = [piece.at[0] + step[0], piece.at[1] + step[1]]; !same(at, to); at = [at[0] + step[0], at[1] + step[1]]) {
      const inTheWay = pieceAt(at)
      if (inTheWay) return inTheWay.color === piece.color || piece.type === 'P' ? null : at
    }
  }
  if (piece.type === 'P') return target ? null : to
  return target?.color === piece.color ? null : to
}

/**
 * Plays one turn: first the changes are applied to the plans, then the pieces move one by one.
 * Blocked pieces get another try as long as at least one piece has moved.
 * A piece that has moved sits out the next freezeTurns turns.
 */
export function playTurn(state: State, changes: readonly Change[], freezeTurns: number): State {
  const turn = state.turn + 1
  const pieces = new Map(state.pieces.map(piece => [piece.id, piece]))

  for (const { piece: id, from, to, stamp } of changes) {
    const piece = pieces.get(id)
    if (piece && stamp > piece.stamp && same(piece.at, from) && (to === null || canPlan(piece, to))) pieces.set(id, { ...piece, plan: to, stamp })
  }

  const pieceAt = (square: Square) => [...pieces.values()].find(piece => same(piece.at, square))
  const first: Color = turn % 2 === 1 ? 'white' : 'black'
  const order = [...pieces.values()]
    .sort((a, b) => a.num - b.num || (a.color === first ? -1 : 1))
    .map(piece => piece.id)

  let moved: boolean
  do {
    moved = false
    for (const id of order) {
      const piece = pieces.get(id)
      if (!piece?.plan || piece.movableFrom > turn) continue
      const to = destination(piece, piece.plan, pieceAt)
      if (!to) continue
      const captured = pieceAt(to)
      if (captured) pieces.delete(captured.id)
      const promoted = piece.type === 'P' && (to[1] === 0 || to[1] === SIZE - 1)
      pieces.set(id, { ...piece, at: to, type: promoted ? 'Q' : piece.type, plan: null, movableFrom: turn + freezeTurns + 1 })
      moved = true
    }
  } while (moved)

  const hasKing = (color: Color) => [...pieces.values()].some(piece => piece.type === 'K' && piece.color === color)
  const white = hasKing('white')
  const black = hasKing('black')
  const result = white && black ? null : white ? 'white' : black ? 'black' : 'draw'
  return { turn, pieces: [...pieces.values()], result }
}
