// The course of a game between several browsers, independent of page and network.
//
// Everybody is either a player of a color or only watches. All browsers are connected with
// each other, and none has a special role. Each one regularly tells the others its status.
//
// A game runs while its players agree on a key, which names the players and the board. Each
// player sends a commit for every turn, even if there is nothing to change. A turn is played
// when its time has come and all commits are there, so all browsers compute the same board.
// As soon as a player is missing, joins or pauses, the key is no longer valid and everybody
// pauses. Then the board with the most turns counts, and the others ask for it.
//
// Players of a color share their plans. A plan can reach a turn through any of their commits,
// and the stamps of the changes decide which one is the latest.

import { canPlan, playTurn, same, type Change, type Color, type Piece, type Square, type State } from './rules'

export interface Settings {
  readonly turnMs: number
  /** Number of turns a piece sits out after moving, 0 or more. */
  readonly freezeTurns: number
  /** Plans for a turn are closed this long before the turn. */
  readonly cutoffMs: number
}

/** The color somebody plays, or null for somebody who only watches. */
export type Side = Color | null

/** What a browser needs to continue the game, also after it has been closed. */
export interface Saved {
  readonly settings: Settings
  readonly side: Side
  readonly state: State
  /** Time left until the next turn when the game was paused. */
  readonly remainingMs: number
  /** Known changes that no turn has included yet: those of the own color, or of both for watchers. */
  readonly pending: readonly Change[]
}

interface Status {
  readonly type: 'status'
  readonly version: number
  /** Names the sender. It changes with every pause, so that agreements from before are void. */
  readonly id: string
  readonly side: Side
  /** The number of turns played, or -1 if the sender does not know the game yet. */
  readonly turn: number
  readonly checksum: number
  /** What the sender is ready to play, or already plays. */
  readonly key: string | null
  readonly running: boolean
  /** The turn that the sender wants to end early, or 0. */
  readonly done: number
  readonly msUntilTurn: number
  /** When this was sent, by the sender's clock. */
  readonly at: number
}

interface Commit {
  readonly type: 'commit'
  readonly key: string
  readonly turn: number
  readonly changes: readonly Change[]
  /** When the sender wants to play the turn, by the sender's clock. */
  readonly at: number
  /** Everybody was done, the turn need not wait for its time. */
  readonly early: boolean
  /** Checksum of the board after an earlier turn. */
  readonly check: readonly [turn: number, checksum: number]
}

export type Message =
  | Status
  | { readonly type: 'pong', readonly at: number, readonly now: number }
  /** Asks for the board. */
  | { readonly type: 'want' }
  | { readonly type: 'board', readonly settings: Settings, readonly state: State, readonly remainingMs: number }
  /** Shares plans with the own color and with watchers. */
  | { readonly type: 'plan', readonly changes: readonly Change[] }
  | Commit
  /** Tells watchers what happened in a turn. */
  | { readonly type: 'turn', readonly turn: number, readonly changes: readonly Change[], readonly checksum: number }

/** alone: no contact. syncing: fetching the board. waiting: a color has no player. */
export type Phase = 'alone' | 'syncing' | 'waiting' | 'paused' | 'running' | 'over'
export type Problem = 'version' | 'unknown game'

export interface Environment {
  /** Sends to one of the connected browsers. Messages to the same browser must arrive in order. */
  readonly send: (message: Message, peer: string) => void
  readonly save: (saved: Saved) => void
  readonly now: () => number
}

interface Peer {
  lastHeard: number
  status: Status | null
  statusArrived: number
  otherVersion: boolean
  pongs: { rtt: number, offset: number }[]
  commits: Map<number, { commit: Commit, arrived: number }>
  /** To whom the plans were sent completely, so that only new ones need to be sent. */
  sharedWith: string
}

type KnownPeer = Peer & { status: Status }

/** Raise this when browsers with different versions can not play with each other. */
export const PROTOCOL_VERSION = 3
/** In turns at least this long, players can end the turn early. In shorter ones, they can pause. */
export const LONG_TURN_MS = 5000
const LOST_AFTER_MS = 2000
const STATUS_MS = 500
const WANT_RETRY_MS = 1000

function hash(text: string): number {
  let hash = 0x811c9dc5
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193)
  return hash >>> 0
}
const checksum = (state: State): number => hash(JSON.stringify(state.pieces))

export class Session {
  /** This player has pressed the button to start or to go on. */
  ready = false

  readonly #env: Environment
  readonly #name = crypto.randomUUID().slice(0, 8)
  #pauses = 0
  #side: Side
  #saved: Saved | null
  #checksum = 0
  #pending = new Map<string, Change>()

  #peers = new Map<string, Peer>()
  #lastTick: number
  #lastStatus = 0
  #sentStatus = ''
  #lastWant = 0
  #lastProgress = 0

  // While running:
  #key: string | null = null
  #members: Peer[] = []
  #nextTurnAt = 0
  #nextCommit = 0
  #commits = new Map<number, Commit>()
  #doneTurn = 0
  /** Pause again after one turn. */
  #singleTurn = false
  #checksums = new Map<number, number>()

  constructor(env: Environment, saved: Saved | null) {
    this.#env = env
    this.#saved = saved
    this.#side = saved?.side ?? null
    this.#lastTick = env.now()
    if (saved) this.#checksum = checksum(saved.state)
    for (const change of saved?.pending ?? []) this.#pending.set(change.piece, change)
  }

  // ---- What the page shows ----

  get saved(): Saved | null { return this.#saved }
  get side(): Side { return this.#side }

  get phase(): Phase {
    if (this.#saved?.state.result) return 'over'
    if (this.#key) return 'running'
    const present = this.#present
    if (present.length === 0) return 'alone'
    if (this.#side === null && this.#saved && present.some(peer => peer.status.running)) return 'running'
    if (!this.#saved || this.#ahead) return 'syncing'
    return this.count('white') > 0 && this.count('black') > 0 ? 'paused' : 'waiting'
  }

  get problem(): Problem | null {
    if (this.#key) return null
    if ([...this.#peers.values()].some(peer => peer.otherVersion)) return 'version'
    const present = this.#present
    return !this.#saved && present.length > 0 && present.every(peer => peer.status.turn < 0) ? 'unknown game' : null
  }

  /** How many are here with this side, including this browser. */
  count(side: Side): number { return this.#present.filter(peer => peer.status.side === side).length + (this.#side === side ? 1 : 0) }
  get playerCount(): number { return this.count('white') + this.count('black') }
  /** How many players have pressed the button, to go on or to end the turn. */
  get readyCount(): number {
    const running = this.phase === 'running'
    const others = this.#players.filter(peer => running ? this.#isDone(peer) : peer.status.key !== null).length
    return others + ((running ? this.done : this.ready) ? 1 : 0)
  }
  /** Others are ready for a game with other players, because not everybody has contact with everybody. */
  get split(): boolean {
    const key = this.#lobbyKey
    return this.phase === 'paused' && this.ready && this.#players.some(peer => peer.status.key !== null && peer.status.key !== key)
  }
  get done(): boolean { return this.#key !== null && this.#doneTurn === this.#currentTurn }
  get isLongTurn(): boolean { return (this.#saved?.settings.turnMs ?? 0) >= LONG_TURN_MS }
  get msUntilTurn(): number {
    const now = this.#env.now()
    if (this.#key) return Math.max(0, this.#nextTurnAt - now)
    const player = this.#present.find(peer => peer.status.running)
    return player ? Math.max(0, player.status.msUntilTurn - (now - player.statusArrived)) : this.#saved?.remainingMs ?? 0
  }
  /** Estimated time a message takes to the slowest of the other browsers. */
  get latencyMs(): number | null {
    const measured = this.#present.filter(peer => peer.pongs.length > 0)
    return measured.length > 0 ? Math.max(...measured.map(peer => bestPong(peer).rtt / 2)) : null
  }
  /** There are connections that look open, but nothing arrives. */
  get silent(): boolean { return this.#peers.size > 0 && ![...this.#peers.values()].some(peer => this.#hears(peer)) }

  /** The latest known plan for a piece, including changes that wait for the next turn. */
  planOf(piece: Piece): Square | null {
    const change = this.#pending.get(piece.id)
    return change && change.stamp > piece.stamp && same(change.from, piece.at) ? change.to : piece.plan
  }

  // ---- What the user does ----

  /** Plays a color or only watches. Players can not change the side while the game is running. */
  choose(side: Side): boolean {
    if (this.#key) return false
    if (side === this.#side) return true
    this.#side = side
    this.ready = false
    this.#pauses++
    for (const id of this.#pending.keys()) if (side && !id.startsWith(side)) this.#pending.delete(id)
    this.#save()
    this.#update()
    return true
  }

  /** Plans a move for a piece of the own color, or removes its plan. Returns whether the plan is possible. */
  plan(pieceId: string, to: Square | null): boolean {
    const state = this.#saved?.state
    const piece = state?.pieces.find(piece => piece.id === pieceId)
    if (!piece || piece.color !== this.#side || state!.result) return false
    if (to && !canPlan(piece, to)) return false
    const current = this.planOf(piece)
    if (to === current || (to && current && same(to, current))) return true
    // Higher than everything known here. The random part decides when two players change a plan at the same moment.
    const latest = Math.max(...state!.pieces.map(piece => piece.stamp), ...[...this.#pending.values()].map(change => change.stamp))
    const change: Change = { piece: piece.id, from: piece.at, to, stamp: Math.floor(latest) + 1 + Math.random() }
    this.#pending.set(piece.id, change)
    this.#withdrawDone()
    for (const [id, peer] of this.#peers) {
      if (peer.sharedWith) this.#env.send({ type: 'plan', changes: [change] }, id)
    }
    this.#save()
    this.#update()
    return true
  }

  /** The one button: ready to start or go on, done with a long turn, or pause. */
  press(): void {
    if (this.#side === null) return
    if (this.#key && this.isLongTurn) this.#doneTurn = this.#currentTurn
    else if (this.#key) this.#halt()
    else if (this.phase === 'paused') {
      this.ready = true
      this.#singleTurn = false
    }
    this.#update()
  }

  /** Pauses the game for everybody, also in long turns, where the button does something else. */
  pause(): void {
    this.ready = false
    this.#halt()
    this.#update()
  }

  /** Ready for one turn, then the game pauses again. */
  step(): void {
    if (this.#side === null || this.phase !== 'paused') return
    this.ready = true
    this.#singleTurn = true
    this.#update()
  }

  // ---- What the network does ----

  connected(id: string): void {
    this.#peers.set(id, {
      lastHeard: this.#env.now(), status: null, statusArrived: 0, otherVersion: false, pongs: [], commits: new Map(), sharedWith: ''
    })
    this.#env.send(this.#status(), id)
    this.#update()
  }

  disconnected(id: string): void {
    this.#peers.delete(id)
    this.#update()
  }

  receive(message: Message, from: string): void {
    this.#noticeSleep()
    const peer = this.#peers.get(from)
    if (!peer) return
    const now = this.#env.now()
    peer.lastHeard = now
    switch (message.type) {
      case 'pong': {
        const rtt = now - message.at
        peer.pongs = [...peer.pongs.slice(-9), { rtt, offset: message.now - message.at - rtt / 2 }]
        break
      }
      case 'want':
        if (this.#saved) {
          const { settings, state } = this.#saved
          this.#env.send({ type: 'board', settings, state, remainingMs: this.msUntilTurn }, from)
        }
        break
      case 'board':
        this.#receiveBoard(message)
        break
      case 'plan':
        this.#receivePlan(message.changes)
        break
      case 'commit':
        this.#receiveCommit(message, peer)
        break
      case 'turn':
        this.#receiveTurn(message)
        break
      case 'status':
        if (message.version === PROTOCOL_VERSION) {
          this.#env.send({ type: 'pong', at: message.at, now }, from)
          peer.status = message
          peer.statusArrived = now
          for (const [turn, { commit }] of peer.commits) if (commit.key !== message.key) peer.commits.delete(turn)
          break
        } // Otherwise fall through.
      default:
        peer.otherVersion = true
    }
    this.#update()
  }

  /** To be called often, at least several times per turn. */
  tick(): void {
    this.#noticeSleep()
    this.#update()
    if (this.#env.now() - this.#lastStatus >= STATUS_MS) this.#sendStatus()
  }

  /** After a pause of the page, what it knows about the others is outdated. */
  #noticeSleep(): void {
    const now = this.#env.now()
    if (now - this.#lastTick > LOST_AFTER_MS) this.#halt()
    this.#lastTick = now
  }

  // ---- Who is here ----

  #hears(peer: Peer): boolean { return this.#env.now() - peer.lastHeard <= LOST_AFTER_MS }
  #isPresent = (peer: Peer): peer is KnownPeer => peer.status !== null && this.#hears(peer)
  get #present(): KnownPeer[] { return [...this.#peers.values()].filter(this.#isPresent) }
  /** The other players. */
  get #players(): KnownPeer[] { return this.#present.filter(peer => peer.status.side !== null) }

  get #id(): string { return `${this.#name}.${this.#pauses}` }

  #status(): Status {
    return {
      type: 'status', version: PROTOCOL_VERSION, id: this.#id, side: this.#side,
      turn: this.#saved?.state.turn ?? -1, checksum: this.#checksum,
      key: this.#key ?? (this.ready ? this.#lobbyKey : null), running: this.#key !== null, done: this.done ? this.#doneTurn : 0,
      msUntilTurn: this.#key ? this.msUntilTurn : this.#saved?.remainingMs ?? 0, at: this.#env.now()
    }
  }

  #sendStatus(): void {
    const status = this.#status()
    this.#lastStatus = status.at
    this.#sentStatus = this.#essence(status)
    for (const id of this.#peers.keys()) this.#env.send(status, id)
  }

  /** The part of the status that the others must know at once when it changes. */
  #essence({ id, side, turn, checksum, key, running, done }: Status): string {
    return JSON.stringify([id, side, key, running, done, running ? 0 : [turn, checksum]])
  }

  /** What this player would play now: with everybody who is here, from this board. */
  get #lobbyKey(): string | null {
    if (!this.#side || !this.#saved || this.#saved.state.result) return null
    const players = [{ id: this.#id, side: this.#side }, ...this.#players.map(peer => peer.status)]
    if (!players.some(({ side }) => side === 'white') || !players.some(({ side }) => side === 'black')) return null
    return [...players.map(({ id, side }) => `${side}:${id}`).sort(), this.#saved.state.turn, this.#checksum].join()
  }

  /** The browser whose board counts because it is further than this one. */
  get #ahead(): KnownPeer | null {
    let best: { turn: number, checksum: number } = { turn: this.#saved?.state.turn ?? -1, checksum: this.#checksum }
    let ahead: KnownPeer | null = null
    for (const peer of this.#present) {
      const { turn, checksum } = peer.status
      // With the same number of turns, the boards are the same, except if a group was split and both parts went on.
      if (turn > best.turn || (turn === best.turn && checksum > best.checksum)) [best, ahead] = [peer.status, peer]
    }
    return ahead
  }

  /** Draws the conclusions from everything that has happened. */
  #update(): void {
    if (this.#key && !this.#stillAgreed) this.#halt()
    if (!this.#key) {
      this.#fetchBoard()
      const key = this.#lobbyKey
      if (!key) this.ready = false
      if (this.ready && this.#players.every(peer => peer.status.key === key)) this.#start(key!)
    }
    if (this.#key) {
      this.#commitDueTurns()
      this.#playDueTurns()
    }
    this.#sharePlans()
    if (this.#essence(this.#status()) !== this.#sentStatus) this.#sendStatus()
  }

  get #stillAgreed(): boolean {
    const players = this.#players
    return players.length === this.#members.length && players.every(peer => this.#members.includes(peer) && peer.status.key === this.#key)
  }

  #fetchBoard(): void {
    const ahead = this.#ahead
    const now = this.#env.now()
    if (!ahead || now - this.#lastWant < WANT_RETRY_MS) return
    // Somebody who watches a running game is always a little behind.
    if (this.#side === null && this.#saved && ahead.status.running && now - this.#lastProgress < WANT_RETRY_MS) return
    this.#lastWant = now
    for (const [id, peer] of this.#peers) if (peer === ahead) this.#env.send({ type: 'want' }, id)
  }

  #receiveBoard({ settings, state, remainingMs }: Message & { type: 'board' }): void {
    const mine = this.#saved?.state.turn ?? -1
    if (this.#key || state.turn < mine || (state.turn === mine && checksum(state) <= this.#checksum)) return
    this.#lastWant = 0
    this.#setState(state, { settings, remainingMs })
  }

  /** Sends all known plans of the own color to everybody who may see them and does not have them yet. */
  #sharePlans(): void {
    for (const [id, peer] of this.#peers) {
      const maySee = this.#side !== null && this.#isPresent(peer) && (peer.status.side === this.#side || peer.status.side === null)
      const sharedWith = maySee ? `${this.#side} ${peer.status!.side} ${peer.status!.id}` : ''
      if (sharedWith && sharedWith !== peer.sharedWith) this.#env.send({ type: 'plan', changes: [...this.#pending.values()] }, id)
      peer.sharedWith = sharedWith
    }
  }

  #receivePlan(changes: readonly Change[]): void {
    const news = changes.filter(change =>
      (this.#side === null || change.piece.startsWith(this.#side)) && change.stamp > (this.#pending.get(change.piece)?.stamp ?? 0))
    if (news.length === 0) return
    for (const change of news) this.#pending.set(change.piece, change)
    this.#withdrawDone()
    if (this.#saved) this.#save()
  }

  // ---- Playing ----

  get #currentTurn(): number { return (this.#saved?.state.turn ?? 0) + 1 }

  #start(key: string): void {
    const { settings, remainingMs } = this.#saved!
    this.ready = false
    this.#key = key
    this.#members = this.#players
    this.#nextCommit = this.#currentTurn
    this.#nextTurnAt = this.#env.now() + Math.max(remainingMs, settings.cutoffMs)
    // The others must know the key before they get the first commit.
    this.#sendStatus()
    // The first commits of the others can already be here.
    for (const peer of this.#members) for (const { commit } of peer.commits.values()) this.#adjustTime(commit, peer)
  }

  /** Stops playing. Changes that were not played yet wait for the next turn. */
  #halt(): void {
    if (!this.#key) return
    this.#saved = { ...this.#saved!, remainingMs: Math.min(this.msUntilTurn, this.#saved!.settings.turnMs) }
    this.#key = null
    this.#members = []
    this.#commits.clear()
    this.#checksums.clear()
    this.#doneTurn = 0
    this.#singleTurn = false
    this.#pauses++
    this.#save()
  }

  /** If the plans of a color change, its players must confirm again, unless their commit is already sent. */
  #withdrawDone(): void {
    if (!this.#commits.has(this.#currentTurn)) this.#doneTurn = 0
  }

  #isDone(peer: KnownPeer): boolean {
    return peer.status.done === this.#currentTurn || peer.commits.get(this.#currentTurn)?.commit.early === true
  }

  #commitDueTurns(): void {
    const { turnMs, cutoffMs } = this.#saved!.settings
    for (;;) {
      const turn = this.#nextCommit
      const at = this.#nextTurnAt + (turn - this.#currentTurn) * turnMs
      const early = turn === this.#currentTurn && this.done && this.#players.every(peer => this.#isDone(peer))
      if (!early && this.#env.now() < at - cutoffMs) return
      const commit: Commit = {
        type: 'commit', key: this.#key!, turn, at, early,
        changes: [...this.#pending.values()], check: [this.#saved!.state.turn, this.#checksum]
      }
      this.#commits.set(turn, commit)
      this.#nextCommit = turn + 1
      for (const [id, peer] of this.#peers) if (this.#members.includes(peer)) this.#env.send(commit, id)
    }
  }

  // A commit can arrive before this browser has started, if another player's "ready" takes longer.
  #receiveCommit(commit: Commit, peer: Peer): void {
    if (commit.key !== peer.status?.key || commit.turn < this.#currentTurn) return
    peer.commits.set(commit.turn, { commit, arrived: this.#env.now() })
    if (commit.key !== this.#key) return
    const expected = this.#checksums.get(commit.check[0])
    if (expected !== undefined && expected !== commit.check[1]) {
      console.error(`The boards differ after turn ${commit.check[0]}.`)
      return this.#halt()
    }
    this.#adjustTime(commit, peer)
  }

  /** The latest time counts, so that all browsers play the turn at the same moment. */
  #adjustTime(commit: Commit, peer: Peer): void {
    if (peer.pongs.length === 0) return
    const at = commit.at - bestPong(peer).offset - (commit.turn - this.#currentTurn) * this.#saved!.settings.turnMs
    if (at > this.#nextTurnAt + 10) this.#nextTurnAt = at
  }

  #playDueTurns(): void {
    while (this.#key) {
      const turn = this.#currentTurn
      const mine = this.#commits.get(turn)
      const theirs = this.#members.map(peer => peer.commits.get(turn))
      if (!mine || !theirs.every(entry => entry !== undefined)) return
      const now = this.#env.now()
      const early = mine.early && theirs.every(({ commit }) => commit.early)
      if (!early && now < this.#nextTurnAt) return

      const { settings, state } = this.#saved!
      const changes = [mine, ...theirs.map(({ commit }) => commit)].flatMap((commit, i) => {
        const side = i === 0 ? this.#side : this.#members[i - 1]!.status!.side
        return commit.changes.filter(change => change.piece.startsWith(side!))
      })
      this.#nextTurnAt = (early ? now : Math.max(this.#nextTurnAt, ...theirs.map(({ arrived }) => arrived))) + settings.turnMs
      this.#commits.delete(turn)
      for (const peer of this.#members) peer.commits.delete(turn)
      this.#setState(playTurn(state, changes, settings.freezeTurns), { settings, remainingMs: settings.turnMs })
      this.#checksums.set(turn, this.#checksum)
      this.#checksums.delete(turn - 100)
      for (const [id, peer] of this.#peers) {
        if (peer.status?.side === null) this.#env.send({ type: 'turn', turn, changes, checksum: this.#checksum }, id)
      }
      if (this.#saved!.state.result || this.#singleTurn) this.#halt()
    }
  }

  // Watchers get this from every player. The first message for a turn counts.
  #receiveTurn({ turn, changes, checksum: expected }: Message & { type: 'turn' }): void {
    if (this.#side !== null || !this.#saved || turn !== this.#currentTurn) return
    const { settings, state } = this.#saved
    const next = playTurn(state, changes, settings.freezeTurns)
    // If this browser has another board, it soon falls behind and asks for the right one.
    if (checksum(next) === expected) this.#setState(next, { settings, remainingMs: settings.turnMs })
  }

  #setState(state: State, { settings, remainingMs }: Pick<Saved, 'settings' | 'remainingMs'>): void {
    this.#checksum = checksum(state)
    this.#lastProgress = this.#env.now()
    for (const { piece: id, stamp } of this.#pending.values()) {
      const piece = state.pieces.find(piece => piece.id === id)
      if (!piece || stamp <= piece.stamp) this.#pending.delete(id)
    }
    this.#saved = { settings, state, remainingMs, side: this.#side, pending: [] }
    this.#save()
  }

  #save(): void {
    if (!this.#saved) return
    this.#saved = { ...this.#saved, side: this.#side, pending: [...this.#pending.values()] }
    this.#env.save(this.#saved)
  }
}

function bestPong({ pongs }: Peer) { return pongs.reduce((best, pong) => pong.rtt < best.rtt ? pong : best) }
