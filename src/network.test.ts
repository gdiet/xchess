import { describe, expect, test } from 'vitest'
import { assess } from './network'

const mapped = (address: string, port: number, related = '0.0.0.0 rport 0') =>
  `candidate:1 1 udp 1677729535 ${address} ${port} typ srflx raddr ${related} generation 0`
const local = 'candidate:1 1 udp 2113937151 3f2a.local 50000 typ host generation 0'

// Each test server is asked alone, then both are asked from the same port.
describe('estimate for direct connections', () => {
  const one = [local, mapped('198.51.100.7', 40001)]
  const two = [local, mapped('198.51.100.7', 40002)]

  test('good if both servers see the same port', () => {
    expect(assess(one, two, [local, mapped('198.51.100.7', 40003)])).toBe('good')
  })

  test('difficult if the servers see different ports', () => {
    expect(assess(one, two, [mapped('198.51.100.7', 40003), mapped('198.51.100.7', 40004)])).toBe('difficult')
  })

  test('difficult if the servers see different addresses', () => {
    expect(assess(one, two, [mapped('198.51.100.7', 40003), mapped('198.51.100.8', 40003)])).toBe('difficult')
  })

  test('good if different ports belong to different network interfaces', () => {
    const both = [mapped('198.51.100.7', 40003, '192.168.1.2 rport 50001'), mapped('203.0.113.9', 40004, '10.0.0.2 rport 50002')]
    expect(assess(one, two, both)).toBe('good')
  })

  test('an additional IPv6 address does not count as a different port', () => {
    expect(assess(one, two, [mapped('198.51.100.7', 40003), mapped('2001:db8::7', 50000)])).toBe('good')
  })

  test('difficult if there is only IPv6, because the other side may not have it', () => {
    const six = [mapped('2001:db8::7', 50000)]
    expect(assess(six, six, six)).toBe('difficult')
  })

  test('bad if no server answers', () => {
    expect(assess([local], [local], [local])).toBe('bad')
  })

  test('unclear if only one server answers, because there is nothing to compare', () => {
    expect(assess(one, [local], one)).toBe('unclear')
    expect(assess([local], two, two)).toBe('unclear')
  })

  test('unclear if the answers are missing when both are asked', () => {
    expect(assess(one, two, [local])).toBe('unclear')
  })
})
