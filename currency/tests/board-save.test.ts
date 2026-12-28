import test from 'node:test'
import assert from 'node:assert/strict'
import { BoardWrites, nextBoard } from '../src/board-save'
import { demoStore } from '../src/rates'
import type { Store } from '../src/types'
test('Changing look keeps rates, fails closed on permissions and invalid inputs', () => {
  const s = demoStore()
  const p = nextBoard(s, {
    look: { showTitle: false, showTime: false, showCredit: false, color: '#ffeedd', background: 'solid', bankEmblem: true },
  })!
  assert.equal(p.rates, s.pub.rates)
  assert.equal(p.look.bankEmblem, false)
  assert.equal(p.look.showTime, false)
  assert.equal(p.look.showCredit, false)
  assert.equal(
    nextBoard({ ...s, emblemAllowed: true }, { look: { bankEmblem: true } })!.look.bankEmblem,
    true,
  )
  assert.equal(nextBoard(s, { look: { shop: '   ' } }), null)
  assert.equal(nextBoard(s, { rates: [] }), null)
})
test('Latest edit wins, writes are serialized and use the acknowledged version', async () => {
  const s = demoStore()
  const calls: string[] = []
  let release!: (s: Store) => void
  const received: string[] = []
  const q = new BoardWrites(
    async (pub, rev) => {
      calls.push(pub.look.shop + rev)
      if (calls.length === 1) return new Promise<Store>((resolve) => (release = resolve))
      return { ...s, pub: { ...pub, id: rev + 1 } }
    },
    (s, next) => received.push((next ?? s.pub).look.shop),
    () => assert.fail('unexpected error'),
  )
  const set = (shop: string) => q.offer(nextBoard(s, { look: { shop } })!, 1)
  set('A')
  set('B')
  const first = q.flush()
  set('C')
  set('D')
  await q.flush()
  assert.deepEqual(calls, ['B1'])
  release({ ...s, pub: { ...s.pub, id: 2 } })
  await first
  assert.deepEqual(calls, ['B1', 'D2'])
  assert.deepEqual(received, ['D', 'D'])
  assert.equal(q.pending, false)
})
test('A conflict drops pending writes instead of overwriting another editor', async () => {
  const s = demoStore()
  let failures = 0
  const q = new BoardWrites(
    async () => {
      throw Error('conflict')
    },
    () => assert.fail(),
    () => failures++,
  )
  q.offer(s.pub, 1)
  const first = q.flush()
  q.offer(s.pub, 1)
  await first
  assert.equal(failures, 1)
  assert.equal(q.pending, false)
})
test('Queued appearance change cannot discard a queued rate change', async () => {
  const s=demoStore()
  const kinds: boolean[]=[]
  const q=new BoardWrites(async (pub, rev, lookOnly) => {
    kinds.push(lookOnly)
    return {...s,pub:{...pub,id:rev+1}}
  },()=>{},()=>assert.fail())
  q.offer(s.pub,1,false)
  q.offer({...s.pub,look:{...s.pub.look,shop:'New'}},1,true)
  await q.flush()
  q.offer(s.pub,2,true)
  await q.flush()
  assert.deepEqual(kinds,[false,true])
})
