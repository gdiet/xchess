import { canMoveNext, moves, Squares, type Bot } from './bot'

/** Plans random moves. Whoever does not beat this bot clearly does not play xchess. */
export const random: Bot<{ chance: number }> = {
  params: {
    /** How likely each piece without a plan gets one when the bot looks at the board, 0 to 1. */
    chance: 0.3
  },
  create: ({ params, random }) => view => {
    const squares = new Squares(view.pieces)
    return view.pieces
      .filter(piece => piece.color === view.color && !piece.plan && canMoveNext(piece, view) && random() < params.chance)
      .map(piece => ({ piece, order: random() }))
      .sort((a, b) => a.order - b.order)
      .flatMap(({ piece }) => {
        const targets = moves(piece, squares)
        return targets.length > 0 ? [{ piece: piece.id, to: targets[Math.floor(random() * targets.length)]! }] : []
      })
  }
}
