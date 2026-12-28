// All bots. A new one needs a file in this directory and an entry here.

import { COMMON_PARAMS, type Bot, type Params } from './bot'
import { greedy } from './greedy'
import { random } from './random'

export const BOTS: Readonly<Record<string, Bot>> = { greedy, random }

export interface Configured {
  readonly name: string
  readonly bot: Bot
  readonly params: Params
}

export const paramsOf = (bot: Bot): Params => ({ ...COMMON_PARAMS, ...bot.params })

/** Finds a bot and sets its parameters. The message of the error is for the user. */
export function configure(name: string, values: Iterable<readonly [string, string]>): Configured {
  const bot = Object.hasOwn(BOTS, name) ? BOTS[name] : undefined
  if (!bot) throw new Error(`There is no bot "${name}". Bots: ${Object.keys(BOTS).join(', ')}.`)
  const params = paramsOf(bot)
  for (const [key, text] of values) {
    if (!Object.hasOwn(params, key)) throw new Error(`The bot "${name}" has no parameter "${key}". Parameters: ${Object.keys(params).join(', ')}.`)
    const value = text.trim() === '' ? NaN : Number(text)
    if (!Number.isFinite(value)) throw new Error(`"${key}" must be a number, not "${text}".`)
    params[key] = value
  }
  if (params.reactionMs! < 0) throw new Error('"reactionMs" must not be negative.')
  return { name, bot, params }
}
