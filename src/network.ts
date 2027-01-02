// Estimates whether the network of this browser allows direct connections to others.
// Two test servers (STUN) tell under which address and port they see this browser. If both see
// the same, other browsers can use that port, too. If not, the port changes with every destination.

export type Assessment = 'good' | 'difficult' | 'bad' | 'unclear'

// Trystero uses the same servers for connecting.
const SERVERS = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] as const
const TIMEOUT_MS = 5000

interface Seen { readonly from: string, readonly as: string, readonly isIPv6: boolean }

/** How the servers see this browser, from ICE candidates like "candidate:1 1 udp 99 1.2.3.4 5678 typ srflx raddr 0.0.0.0 rport 0". */
function seen(candidates: readonly string[]): Seen[] {
  return candidates.map(candidate => candidate.split(' ')).filter(parts => parts[7] === 'srflx')
    .map(parts => ({ from: `${parts[9]} ${parts[11]}`, as: `${parts[4]} ${parts[5]}`, isIPv6: parts[4]!.includes(':') }))
}

/**
 * The browser lists equal answers only once. So each server is also asked alone,
 * to tell two equal answers from a missing one.
 */
export function assess(first: readonly string[], second: readonly string[], both: readonly string[]): Assessment {
  const all = [first, second, both].map(seen)
  const [one, two, compared] = all.map(list => list.filter(({ isIPv6 }) => !isIPv6))
  if (!one!.length && !two!.length && !compared!.length) return all.some(list => list.length) ? 'difficult' : 'bad'
  // Each network interface has its own port, so only answers to the same one are compared.
  const differ = compared!.some(a => compared!.some(b => a.from === b.from && a.as !== b.as))
  if (differ) return 'difficult'
  return one!.length && two!.length && compared!.length ? 'good' : 'unclear'
}

/** Asks the servers from a new port and returns the ICE candidates. */
async function ask(urls: readonly string[]): Promise<string[]> {
  const connection = new RTCPeerConnection({ iceServers: urls.map(url => ({ urls: url })) })
  try {
    const candidates: string[] = []
    const done = new Promise<void>(resolve => {
      setTimeout(resolve, TIMEOUT_MS)
      connection.addEventListener('icecandidate', ({ candidate }) => {
        if (candidate?.candidate) candidates.push(candidate.candidate)
        else if (!candidate) resolve()
      })
    })
    connection.createDataChannel('test')
    await connection.setLocalDescription(await connection.createOffer())
    await done
    return candidates
  } finally {
    connection.close()
  }
}

export async function assessNetwork(): Promise<Assessment> {
  const [first, second, both] = await Promise.all([ask([SERVERS[0]]), ask([SERVERS[1]]), ask(SERVERS)])
  return assess(first, second, both)
}
