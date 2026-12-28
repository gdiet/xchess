// The page on which a bot plays. Its address says everything: bot.html?bot=greedy&attack=2&color=black#<game>

import './style.css'
import { Board } from './board'
import { BOTS, configure, paramsOf, type Configured } from './bots'
import { BotSeat } from './bots/seat'
import { MAX_BROWSERS, type Connection } from './connection'
import { duration, findSeat, gameIdOf, join, load, PROBLEMS, store } from './join'
import type { Color } from './rules'
import { Session } from './session'

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => get<HTMLInputElement>(id)
const select = (id: string) => get<HTMLSelectElement>(id)

const DEFAULT_BOT = 'greedy'
const NAMES = { white: 'White', black: 'Black' }

// ---- The address ----

interface Address { readonly bot: Configured, readonly color: Color | null }

function parse(query: URLSearchParams): Address {
  const color = query.get('color') || null
  if (color !== null && color !== 'white' && color !== 'black') throw new Error(`"color" must be white or black, not "${color}".`)
  const values = [...query].filter(([key]) => key !== 'bot' && key !== 'color')
  return { bot: configure(query.get('bot') ?? DEFAULT_BOT, values), color }
}

// ---- Choosing a bot ----

function showCreate(problem: string | null, query: URLSearchParams): void {
  get('create').hidden = false
  get('bad-link').hidden = problem === null
  get('bad-link').textContent = problem
  if (gameIdOf(location.href)) input('game-link').value = new URL(`./${location.hash}`, location.href).href
  const color = query.get('color') ?? ''
  if (color in NAMES) select('color').value = color

  for (const name of Object.keys(BOTS)) select('bot').add(new Option(name))
  const name = query.get('bot') ?? DEFAULT_BOT
  select('bot').value = Object.hasOwn(BOTS, name) ? name : DEFAULT_BOT
  const showParams = (values?: URLSearchParams) => {
    get('params').replaceChildren(...Object.entries(paramsOf(BOTS[select('bot').value]!)).map(([key, value]) => {
      const row = document.createElement('p')
      const label = document.createElement('label')
      const field = document.createElement('input')
      Object.assign(field, { id: `param-${key}`, name: key, type: 'number', step: 'any', required: true, value: values?.get(key) || String(value) })
      Object.assign(label, { htmlFor: field.id, textContent: key })
      row.append(label, ' ', field)
      return row
    }))
  }
  showParams(query)
  select('bot').onchange = () => showParams()

  const link = input('game-link')
  link.oninput = () => link.setCustomValidity('')
  get('settings').onsubmit = event => {
    event.preventDefault()
    const gameId = gameIdOf(link.value)
    if (!gameId) {
      link.setCustomValidity('This link is incomplete.')
      link.reportValidity()
      return
    }
    const bot = select('bot').value
    const next = new URLSearchParams({ bot })
    if (select('color').value) next.set('color', select('color').value)
    // The address only names what differs from the defaults.
    const defaults = paramsOf(BOTS[bot]!)
    for (const field of get('params').querySelectorAll('input')) {
      if (field.valueAsNumber !== defaults[field.name]) next.set(field.name, field.value)
    }
    const target = `?${next}#${gameId}`
    // With the same query, the browser would not load the page again.
    if (`?${next}` === location.search && location.hash === `#${gameId}`) location.reload()
    else location.href = target
  }
}

// ---- Playing ----

async function showGame(gameId: string, { bot, color }: Address): Promise<void> {
  get('game').hidden = false
  // Bots save their games apart from those of people, so that a bot never continues in the place of a person.
  const saveAs = `bot:${gameId}`
  const seat = await findSeat(saveAs)
  const saved = load(saveAs, seat)
  let connection: Connection | null = null
  let full = false
  // The bot chooses its color again each time, because another tab may play it by now.
  const session = new Session({
    now: () => Date.now(),
    send: (message, peer) => connection?.send(message, peer),
    save: saved => store(saveAs, seat, saved)
  }, saved && { ...saved, side: null, pending: [] })
  const player = new BotSeat(session, { bot, color, random: Math.random, now: () => performance.now() })

  const board = new Board(get('board'), () => {})
  get('pause').onclick = () => { player.pause(); render() }
  get('step').onclick = () => { player.step(); render() }
  get('go').onclick = () => { player.go(); render() }
  get('about').textContent = `${bot.name}: ${Object.entries(bot.params).map(([key, value]) => `${key} ${value}`).join(', ')}`
  document.title = `xChess bot ${bot.name}`
  const again = new URL(location.href)
  again.searchParams.set('edit', '')
  get<HTMLAnchorElement>('new').href = again.href

  function texts(): [status: string, detail?: string] {
    const { phase, side, saved } = session
    if (session.problem) return [PROBLEMS[session.problem]]
    if (saved?.state.result) return [saved.state.result === 'draw' ? 'A draw: both kings are captured.' : `${NAMES[saved.state.result]} wins.`]
    if (full && phase === 'alone') return [`This game is full, ${MAX_BROWSERS} browsers are already connected.`]
    if (!saved || phase === 'alone') return ['Looking for the others ...', 'The game must be open in another window or on another device.']
    if (phase === 'syncing') return ['Loading the game ...']
    if (!side) {
      const { wanted } = player
      if (wanted) return [`${NAMES[wanted]} already has a player.`, 'The bot joins when the color is free.']
      const taken = session.count('white') > 0
      return taken ? ['Both colors have players.', 'The bot joins when a color is free.'] : ['Waiting until somebody has chosen a color.', 'The bot takes the other one.']
    }
    if (phase === 'waiting') return [`${NAMES[side === 'white' ? 'black' : 'white']} has no player.`]
    if (player.mode === 'hold' && phase === 'paused') return [`Paused after turn ${saved.state.turn}.`]
    if (phase === 'paused') return ['Waiting for the other players.', `${session.readyCount} of ${session.playerCount} players are ready.`]
    const wait = session.isLongTurn ? `Next turn in ${duration(session.msUntilTurn)}. ` : ''
    return ['Playing', `${wait}Keep this page visible, browsers slow down hidden pages.`]
  }

  let shown = ''
  function render(): void {
    const { saved, side, phase } = session
    const [status, detail] = texts()
    const { mode } = player
    const key = JSON.stringify([status, detail, saved?.state.turn, saved?.pending, side, phase, mode])
    if (key === shown) return
    shown = key
    get('status').textContent = `${side ? `${NAMES[side]} · ` : ''}${status}`
    get('detail').textContent = detail ?? ''
    const playing = side !== null && phase !== 'over'
    get<HTMLButtonElement>('pause').disabled = !playing || mode === 'hold'
    get<HTMLButtonElement>('step').disabled = !playing || mode !== 'hold'
    get<HTMLButtonElement>('go').disabled = !playing || mode !== 'hold'
    get('board').hidden = !saved
    if (saved) {
      board.show({
        state: saved.state, color: side, locked: true, freezeTurns: saved.settings.freezeTurns,
        planOf: piece => piece.color === side ? session.planOf(piece) : null
      })
    }
  }

  connection = join(gameId, session, {
    list: get('steps'),
    onFull: isFull => { full = isFull },
    onTick: () => { player.tick(); render() }
  })
  render()
}

addEventListener('hashchange', () => location.reload())
const query = new URLSearchParams(location.search)
const edit = query.has('edit')
query.delete('edit')
const gameId = gameIdOf(location.href)
let address: Address | null = null
let problem: string | null = null
try {
  address = parse(query)
  if (!gameId && location.hash.length > 1) problem = 'The link of the game is incomplete.'
} catch (error) { problem = (error as Error).message }
if (address && gameId && !edit) void showGame(gameId, address)
else showCreate(problem, query)
