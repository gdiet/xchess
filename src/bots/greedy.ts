import type { PieceType } from '../rules'
import { canMoveNext, moves, Squares, type Bot, type SeenPiece, type View, type Wish } from './bot'
import { canPlan, destination, same, type Square } from '../rules'

const VALUE: Record<PieceType, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 100 }
/** A threat by a frozen piece is less urgent. */
const FROZEN_THREAT = 0.3

/** Rates every single move and prefers the best. It does not look further ahead. */
export const greedy: Bot<{ attack: number, defense: number, advance: number, noise: number }> = {
  params: {
    /** Weight of the pieces it can capture. */
    attack: 1,
    /** Weight of own pieces that the enemy could capture, before and after the move. */
    defense: 0.5,
    /** Value of coming one square closer to the enemy king, or of moving a pawn forward. */
    advance: 0.1,
    /** Random part of the rating, so that games differ. */
    noise: 0.05
  },
  create: ({ params, random }) => view => {
    const squares = new Squares(view.pieces)
    const dangerNow = danger(view.pieces, view)
    const king = view.pieces.find(piece => piece.type === 'K' && piece.color !== view.color)
    const wishes: (Wish & { rating: number })[] = []
    for (const piece of view.pieces) {
      if (piece.color !== view.color || !canMoveNext(piece, view)) continue
      let best: { to: Square, rating: number } | null = null
      for (const to of moves(piece, squares)) {
        const captured = squares.at(to)
        const after = view.pieces.flatMap(other => other === captured ? [] : [other === piece ? { ...piece, at: to } : other])
        const rating = params.attack * (captured ? VALUE[captured.type] : 0)
          + params.defense * (dangerNow - danger(after, view))
          + params.advance * progress(piece, to, king)
          + params.noise * random()
        if (rating > (best?.rating ?? 0)) best = { to, rating }
      }
      if (best && !(piece.plan && same(piece.plan, best.to))) wishes.push({ piece: piece.id, ...best })
      // A plan that no longer makes sense would otherwise wait until the way is free.
      if (!best && piece.plan) wishes.push({ piece: piece.id, to: null, rating: 0 })
    }
    return wishes.sort((a, b) => b.rating - a.rating)
  }
}

/** The value of all own pieces that the enemy could capture. */
function danger(pieces: readonly SeenPiece[], view: View): number {
  const squares = new Squares(pieces)
  const enemies = pieces.filter(piece => piece.color !== view.color)
  let sum = 0
  for (const { color, type, at } of pieces) {
    if (color !== view.color) continue
    let threat = 0
    for (const enemy of enemies) {
      const weight = canMoveNext(enemy, view) ? 1 : FROZEN_THREAT
      if (weight <= threat || !canPlan(enemy, at)) continue
      const reached = destination(enemy, at, squares.at)
      if (reached && same(reached, at)) threat = weight
    }
    sum += threat * VALUE[type]
  }
  return sum
}

function progress(piece: SeenPiece, to: Square, king: SeenPiece | undefined): number {
  if (piece.type === 'K' || !king) return 0
  if (piece.type === 'P') return Math.abs(to[1] - piece.at[1])
  const distance = (at: Square) => Math.max(Math.abs(at[0] - king.at[0]), Math.abs(at[1] - king.at[1]))
  return distance(piece.at) - distance(to)
}
