// The command line of the arena: npm run arena -- greedy:attack=2 random --games 1000

import { interval, match, score, type Pairing } from './arena'
import { BOTS, configure, paramsOf, type Configured } from './bots'

declare const process: { argv: string[], exitCode: number }

const OPTIONS = { games: 1000, seed: 1, turn: 200, freeze: 25, cutoff: 200, 'max-turns': 5000 }
/** The smallest and the largest value. */
const LIMITS: Record<keyof typeof OPTIONS, readonly [number, number]> = {
  games: [1, 1e9], seed: [0, 1e9], turn: [100, 7 * 24 * 3600 * 1000], freeze: [0, 1000], cutoff: [0, 5000], 'max-turns': [1, 1e9]
}

const USAGE = `npm run arena -- <bot> <bot> ... [options]

A bot is a name, with parameters if needed: greedy:attack=2,reactionMs=400
Every bot plays against every other one. The score counts draws and stopped games as half a win.

Bots and their parameters:
${Object.entries(BOTS).map(([name, bot]) => `  ${name}: ${Object.entries(paramsOf(bot)).map(entry => entry.join('=')).join(', ')}`).join('\n')}

Options: ${Object.entries(OPTIONS).map(([name, value]) => `--${name} ${value}`).join(', ')}
  turn and cutoff in milliseconds, freeze in turns`

function parse(args: readonly string[]) {
  const options = { ...OPTIONS }
  const entries: { label: string, bot: Configured }[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg.startsWith('--')) {
      const name = arg.slice(2) as keyof typeof OPTIONS
      if (!Object.hasOwn(OPTIONS, name)) throw new Error(`There is no option "${arg}".`)
      const [min, max] = LIMITS[name]
      const value = Number(args[++i] ?? NaN)
      if (!Number.isInteger(value) || value < min || value > max) throw new Error(`"${arg}" must be a whole number from ${min} to ${max}.`)
      options[name] = value
    } else {
      const [name, list] = arg.split(/:(.*)/s) as [string, string?]
      const values = (list ?? '').split(',').filter(part => part).map(part => part.split(/=(.*)/s).slice(0, 2).concat('').slice(0, 2) as [string, string])
      entries.push({ label: arg, bot: configure(name, values) })
    }
  }
  if (entries.length < 2) throw new Error('The arena needs at least two bots.')
  return { options, entries }
}

const percent = (value: number) => `${(value * 100).toFixed(1)} %`

function row(labels: readonly [string, string], pairing: Pairing): Record<string, string | number> {
  const [low, high] = interval(pairing)
  return {
    bot: labels[0], against: labels[1], wins: pairing.wins, losses: pairing.losses, draws: pairing.draws, stopped: pairing.stopped,
    score: percent(score(pairing)), '95 % range': `${percent(low)} to ${percent(high)}`, 'turns per game': Math.round(pairing.averageTurns)
  }
}

try {
  const { options, entries } = parse(process.argv.slice(2))
  const settings = { turnMs: options.turn, freezeTurns: options.freeze, cutoffMs: options.cutoff }
  const start = performance.now()
  const rows = entries.flatMap((a, i) => entries.slice(i + 1).map(b =>
    row([a.label, b.label], match([a.bot, b.bot], options.games, { settings, seed: options.seed, maxTurns: options['max-turns'] }))))
  console.table(rows)
  console.log(`${rows.length * options.games} games in ${((performance.now() - start) / 1000).toFixed(1)} s`)
} catch (error) {
  console.error(`${(error as Error).message}\n\n${USAGE}`)
  process.exitCode = 1
}
