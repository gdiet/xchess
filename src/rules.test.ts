import { describe, expect, test } from 'vitest'
import { canPlan, initialState, playTurn, type Change, type Color, type Piece, type PieceType, type Square, type State } from './rules'

const square = (name: string): Square => [name.charCodeAt(0) - 97, Number(name[1]) - 1]
const name = ([col, row]: Square) => String.fromCharCode(97 + col) + (row + 1)

/** Pieces like "wK5e1": color, type, number, square. Both kings are added in a corner if missing. */
function board(...pieces: string[]): State {
  const all = [...pieces]
  if (!pieces.some(p => p.startsWith('wK'))) all.push('wK16h1')
  if (!pieces.some(p => p.startsWith('bK'))) all.push('bK16h8')
  return {
    turn: 0, result: null,
    pieces: all.map((text): Piece => {
      const [, c, type, num, at] = /^([wb])([KQRBNP])(\d+)(..)$/.exec(text)!
      const color: Color = c === 'w' ? 'white' : 'black'
      return { id: `${color}${num}`, color, num: Number(num), type: type as PieceType, at: square(at!), movableFrom: 1, plan: null, stamp: 0 }
    })
  }
}

/** Plays turns, each with moves like "a2a4". A move to the square itself removes the plan. */
function play(state: State, turns: string[][], freeze = 3): State {
  return turns.reduce((current, moves) => playTurn(current, moves.map((move, i): Change => {
    const from = square(move.slice(0, 2)), to = square(move.slice(2))
    const piece = current.pieces.find(p => name(p.at) === name(from))!
    return { piece: piece.id, from, to: name(from) === name(to) ? null : to, stamp: current.turn + 1 + i / 100 }
  }), freeze), state)
}

const show = (state: State) => state.pieces
  .filter(p => p.num !== 16 || p.type !== 'K')
  .map(p => `${p.color[0]}${p.type}${name(p.at)}`).sort().join(' ')

describe('start', () => {
  test('numbers mirror each other on both sides', () => {
    const { pieces } = initialState()
    expect(pieces).toHaveLength(32)
    const at = (id: string) => name(pieces.find(p => p.id === id)!.at)
    expect([at('white1'), at('white5'), at('white9'), at('white16')]).toEqual(['a1', 'e1', 'a2', 'h2'])
    expect([at('black1'), at('black5'), at('black9'), at('black16')]).toEqual(['a8', 'e8', 'a7', 'h7'])
    expect(pieces.find(p => p.id === 'black5')!.type).toBe('K')
  })
})

describe('planning', () => {
  const allowed = (piece: string, to: string) => canPlan(board(piece).pieces[0]!, square(to))
  test('pieces in the way do not matter', () => {
    const bishop = initialState().pieces.find(p => p.id === 'white3')!
    expect(canPlan(bishop, square('g5'))).toBe(true)
    expect(canPlan(bishop, square('c4'))).toBe(false)
  })
  test('gaits', () => {
    expect(allowed('wK1e4', 'f5')).toBe(true)
    expect(allowed('wK1e4', 'g4')).toBe(false)
    expect(allowed('wN1e4', 'f6')).toBe(true)
    expect(allowed('wN1e4', 'g6')).toBe(false)
    expect(allowed('wR1e4', 'e8')).toBe(true)
    expect(allowed('wR1e4', 'f5')).toBe(false)
    expect(allowed('wQ1e4', 'f6')).toBe(false)
  })
  test('pawns move forward, two squares only from the start, and diagonally by one', () => {
    expect(allowed('wP1e2', 'e4')).toBe(true)
    expect(allowed('wP1e3', 'e5')).toBe(false)
    expect(allowed('wP1e2', 'd3')).toBe(true)
    expect(allowed('wP1e2', 'e1')).toBe(false)
    expect(allowed('bP1e7', 'e5')).toBe(true)
    expect(allowed('bP1e7', 'e8')).toBe(false)
  })
  test('squares off the board and the own square are refused', () => {
    const rook = board('wR1a1').pieces[0]!
    expect(canPlan(rook, [0, 8])).toBe(false)
    expect(canPlan(rook, [-1, 0])).toBe(false)
    expect(canPlan(rook, [0, 0.5])).toBe(false)
    expect(canPlan(rook, [0, 0])).toBe(false)
  })
})

describe('order', () => {
  test('white 1 moves before black 1 in odd turns, after it in even turns', () => {
    const start = board('wR1a1', 'bR1a8')
    expect(show(play(start, [['a1a8', 'a8b8']]))).toBe('wRa8')
    expect(show(play(start, [[], ['a1a8', 'a8b8']]))).toBe('bRb8 wRa8')
  })
  test('low numbers move before high numbers of either color', () => {
    expect(show(play(board('wR5a1', 'bR2a8'), [['a1a8', 'a8b8']]))).toBe('bRb8 wRa8')
  })
})

describe('blocked pieces', () => {
  test('a piece follows its own piece within the same turn', () => {
    expect(show(play(board('wR1a1', 'wR2a4'), [['a1a4', 'a4a6']]))).toBe('wRa4 wRa6')
  })
  test('a chain of pieces resolves in several passes', () => {
    expect(show(play(board('wR1a1', 'wR2a2', 'wR3a3'), [['a1a2', 'a2a3', 'a3a4']]))).toBe('wRa2 wRa3 wRa4')
  })
  test('two own pieces can not swap', () => {
    expect(show(play(board('wR1a1', 'wR2a4'), [['a1a4', 'a4a1']]))).toBe('wRa1 wRa4')
  })
  test('a blocked plan stays and is executed in a later turn', () => {
    expect(show(play(board('wR1a1', 'wR2a4'), [['a1a4'], [], ['a4b4']]))).toBe('wRa4 wRb4')
  })
  test('a covering piece recaptures in the same turn', () => {
    expect(show(play(board('wR1a1', 'wN2a4', 'bR3h4'), [['a1a4'], ['h4a4']]))).toBe('wRa4')
  })
  test('a frozen piece does not recapture', () => {
    expect(show(play(board('wR1b1', 'wN2a4', 'bR3h4'), [['b1a1'], ['a1a4', 'h4a4']]))).toBe('bRa4 wRa1')
  })
  test('a plan can be removed', () => {
    expect(show(play(board('wR1a1', 'wR2a4'), [['a1a4'], ['a1a1', 'a4b4']]))).toBe('wRa1 wRb4')
  })
  test('the plan of a captured piece is gone', () => {
    const state = play(board('bR1a8', 'wR2a1', 'wR3b1'), [['a8a1', 'a1b1']])
    expect(show(state)).toBe('bRa1 wRb1')
    expect(state.pieces.every(p => p.plan === null)).toBe(true)
  })
})

describe('pieces in the way', () => {
  test('an enemy piece on the way is captured instead', () => {
    expect(show(play(board('wB1a1', 'bP9c3'), [['a1e5']]))).toBe('wBc3')
  })
  test('an own piece on the way blocks', () => {
    expect(show(play(board('wB1a1', 'wP9c3', 'bP9e5'), [['a1e5']]))).toBe('bPe5 wBa1 wPc3')
  })
  test('knights jump', () => {
    expect(show(play(board('wN2b1', 'wP9b2', 'bP9b3'), [['b1c3']]))).toBe('bPb3 wNc3 wPb2')
  })
})

describe('pawns', () => {
  test('wait for a diagonal target', () => {
    const waiting = play(board('wP9e4', 'bR1d8'), [['e4d5']])
    expect(show(waiting)).toBe('bRd8 wPe4')
    expect(show(play(waiting, [['d8d5']]))).toBe('wPd5')
  })
  test('do not capture an own piece diagonally', () => {
    expect(show(play(board('wP9e4', 'wR1d5'), [['e4d5']]))).toBe('wPe4 wRd5')
  })
  test('do not capture forward, also not on the way', () => {
    expect(show(play(board('wP9e2', 'bR1e4'), [['e2e4']]))).toBe('bRe4 wPe2')
    expect(show(play(board('wP9e2', 'bR1e3'), [['e2e4']]))).toBe('bRe3 wPe2')
  })
  test('become a queen on the last row', () => {
    expect(show(play(board('wP9a7', 'bP9b2'), [['a7a8', 'b2b1']]))).toBe('bQb1 wQa8')
  })
})

test.each([0, 1, 3])('a piece sits out %i turns after moving', freeze => {
  const moved = play(board('wR1a1'), [['a1a2']], freeze)
  const waiting = freeze > 0 ? play(moved, [['a2a3'], ...Array(freeze - 1).fill([])], freeze) : moved
  expect(show(waiting)).toBe('wRa2')
  expect(show(play(waiting, [freeze > 0 ? [] : ['a2a3']], freeze))).toBe('wRa3')
})

test('a change is void if the piece has moved since', () => {
  const state = play(board('wR1a1'), [['a1a2']])
  expect(playTurn(state, [{ piece: 'white1', from: square('a1'), to: square('a5'), stamp: 1 }], 1).pieces[0]!.plan).toBeNull()
})

describe('end', () => {
  test('whoever captures the king wins', () => {
    expect(play(board('wR1a1', 'bK5a8'), [['a1a8']]).result).toBe('white')
  })
  test('both kings captured in one turn is a draw, whoever moves first', () => {
    const start = board('wR1a1', 'bK5a8', 'bR2b8', 'wK5b1')
    expect(play(start, [['a1a8', 'b8b1']]).result).toBe('draw')
    expect(play(start, [[], ['a1a8', 'b8b1']]).result).toBe('draw')
  })
  test('if the kings attack each other, the one that moves first wins', () => {
    const start = board('wK5e4', 'bK5e5')
    expect(play(start, [['e4e5', 'e5e4']]).result).toBe('white')
    expect(play(start, [[], ['e4e5', 'e5e4']]).result).toBe('black')
  })
})

test('of several changes for a piece the latest counts, in any order and also if one comes late', () => {
  const state = board('wR1a1', 'wP9a2')
  const change = (to: string | null, stamp: number): Change => ({ piece: 'white1', from: square('a1'), to: to ? square(to) : null, stamp })
  const planAfter = (...turns: Change[][]) => turns.reduce((current, changes) => playTurn(current, changes, 3), state).pieces[0]!.plan
  expect(planAfter([change('a4', 1), change('a5', 2)])).toEqual(square('a5'))
  expect(planAfter([change('a5', 2), change('a4', 1)])).toEqual(square('a5'))
  expect(planAfter([change('a5', 2)], [change('a4', 1)])).toEqual(square('a5'))
  expect(planAfter([change(null, 3)], [change('a4', 1)])).toBeNull()
})
