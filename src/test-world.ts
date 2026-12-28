import { expect } from 'vitest'
import { initialState, type State } from './rules'
import { Session, type Message, type Saved, type Settings } from './session'

type Kind = Message['type']

/** Several browsers with clocks that differ, and a network with delay, in virtual time. */
export class World {
  time = 0
  /** Time a message takes from the first browser to the second one. */
  delay = (_from: string, _to: string): number => 50
  /** Messages for which this is true are lost. */
  lost = (_from: string, _to: string): boolean => false
  asleep = new Set<string>()
  /** Called after each tick of a browser. */
  afterTick: Record<string, () => void> = {}
  stored: Record<string, Saved | null> = {}
  sessions: Record<string, Session> = {}
  history: Record<string, Map<number, { time: number, board: string }>> = {}
  sent: { from: string, to: string, type: Kind }[] = []
  #links = new Set<string>()
  #mail: { due: number, from: string, to: string, message: Message }[] = []

  constructor(settings: Settings, names: readonly string[] = ['white', 'black'], state: State = initialState()) {
    this.stored[names[0]!] = { settings, side: null, state, remainingMs: settings.turnMs, pending: [] }
    for (const name of names) this.open(name)
  }

  /** Opens the page. The name tells the side: white..., black..., or somebody who only watches. */
  open(name: string): Session {
    const clock = 1_000_000 + 12_345 * Object.keys(this.history).length
    this.history[name] ??= new Map()
    return this.sessions[name] = new Session({
      now: () => clock + this.time,
      send: (message, to) => {
        this.sent.push({ from: name, to, type: message.type })
        if (!this.lost(name, to)) this.#mail.push({ due: this.time + this.delay(name, to), from: name, to, message: JSON.parse(JSON.stringify(message)) })
      },
      save: saved => {
        this.stored[name] = JSON.parse(JSON.stringify(saved))
        const { turn, pieces } = saved.state
        if (!this.history[name]!.has(turn)) this.history[name]!.set(turn, { time: this.time, board: JSON.stringify(pieces) })
      }
    }, this.stored[name] ?? null)
  }

  run(ms: number, step = 10) {
    for (const end = this.time + ms; this.time < end;) {
      this.time += step
      for (const [name, session] of Object.entries(this.sessions)) {
        if (this.asleep.has(name)) continue
        const due = this.#mail.filter(mail => mail.to === name && mail.due <= this.time)
        if (due.length > 0) this.#mail = this.#mail.filter(mail => !due.includes(mail))
        for (const { from, message } of due) session.receive(message, from)
        session.tick()
        this.afterTick[name]?.()
      }
    }
  }

  link(a: string, b: string) {
    const link = [a, b].sort().join()
    if (a === b || this.#links.has(link)) return
    this.#links.add(link)
    this.sessions[a]!.connected(b)
    this.sessions[b]!.connected(a)
  }
  /** Connects these browsers with all others, and they take their sides. */
  connect(...names: string[]) {
    if (names.length === 0) names = Object.keys(this.sessions)
    for (const a of names) for (const b of Object.keys(this.sessions)) this.link(a, b)
    this.run(200)
    for (const name of names) this.sessions[name]!.choose(name.startsWith('white') ? 'white' : name.startsWith('black') ? 'black' : null)
    this.run(1000)
  }
  /** The connection breaks, and both sides notice it. */
  cut(...names: string[]) {
    for (const link of this.#links) {
      const [a, b] = link.split(',') as [string, string]
      if (!names.includes(a) && !names.includes(b)) continue
      this.#links.delete(link)
      this.#mail = this.#mail.filter(({ from, to }) => [from, to].sort().join() !== link)
      this.sessions[a]?.disconnected(b)
      this.sessions[b]?.disconnected(a)
    }
  }
  /** Closes the page. */
  close(name: string) { this.cut(name); delete this.sessions[name] }
  press(...names: string[]) { for (const name of names) this.sessions[name]!.press() }
  pressAll() { this.press(...Object.keys(this.sessions)) }
  start() { this.connect(); this.pressAll(); this.run(100) }

  get white() { return this.sessions.white! }
  get black() { return this.sessions.black! }
  get turns() { return Object.values(this.sessions).map(session => session.saved!.state.turn) }
  get phases() { return Object.values(this.sessions).map(session => session.phase) }

  expectSameHistory() {
    const boards = new Map<number, string>()
    for (const [name, history] of Object.entries(this.history)) {
      for (const [turn, { board }] of history) {
        if (!boards.has(turn)) boards.set(turn, board)
        expect(board, `${name}, turn ${turn}`).toBe(boards.get(turn))
      }
    }
  }
}
