// Fake SHRINCSnet transactions shaped like the real explorer API, with witness sizes seen on the network.
const h = (bytes) => 'ab'.repeat(bytes);
const p2mr = (addr, value) => ({ scriptpubkey_type: 'v2_p2mr', scriptpubkey_address: addr, value });
const spend = (addr, value, witness) => ({ prevout: p2mr(addr, value), witness: witness.map(h), is_coinbase: false });
const tid = (n) => n.toString(16).padStart(64, '0');

export const MINER = 'tb1qp6227vn3a92tx993jz0t4y23enaafvvz2q0xnl';
export function blockTxs() {
  return [
    { txid: tid(1), fee: 0, vin: [{ is_coinbase: true, witness: [h(32)] }], vout: [{ scriptpubkey_type: 'v0_p2wpkh', scriptpubkey_address: MINER, value: 5001767436 }, { scriptpubkey_type: 'op_return', value: 0 }] },
    { txid: tid(2), fee: 1578, vin: [spend('tb1zloop', 20092426, [5778, 49, 33])], vout: [p2mr('tb1zloop', 20090848)] },
    { txid: tid(3), fee: 1578, vin: [spend('tb1zloop', 20090848, [5778, 49, 33])], vout: [p2mr('tb1zloop', 20089270)] },
    { txid: tid(4), fee: 170, vin: [spend('tb1zstate', 4257160, [549, 51, 33])], vout: [p2mr('tb1zstate', 4256990), { scriptpubkey_type: 'op_return', value: 0 }] },
    { txid: tid(5), fee: 394, vin: [spend('tb1zp521', 116396, [132, 68, 33])], vout: [p2mr('tb1zdest', 100000), p2mr('tb1zp521', 16002)] },
    { txid: tid(6), fee: 702, vin: [spend('tb1zodd', 100000, [698, 117, 33])], vout: [p2mr('tb1zodd', 99298)] },
    { txid: tid(7), fee: 63772, vin: [spend('tb1zover', 98395, [549, 51, 33])], vout: [p2mr('tb1zover', 34623)] },
    { txid: tid(8), fee: 165, vin: [{ prevout: { scriptpubkey_type: 'v0_p2wpkh', scriptpubkey_address: MINER, value: 5000000000 }, witness: [h(71), h(33)] }],
      vout: [p2mr('tb1zfresh', 100000000), { scriptpubkey_type: 'v1_p2tr', scriptpubkey_address: 'tb1ptaproot', value: 4899999835 }] },
  ];
}

const ART = (ch) => ch.repeat(441);
export function launchpadCoins() {
  return [
    { name: 'Quantum Proof Cat', symbol: 'QPC', description: 'The actual quantum proof cat', mint: 'QPCmint111', created_at: 1796868743, tags: ['holders'],
      art: ART('b'), coin_page: 'https://useshrincs.fun/coin/QPCmint111', pump_url: 'https://pump.fun/coin/QPCmint111',
      paint: { status: 'painted', height: 768, painted_at: 1796870197, txs: 462, sats: 28016016, art: ART('d'),
        block_hash: '0000013d18ec271f1cf5c3451582b8106d0099d2c661b5374aafacd0d0952c39', first_txid: '733e97be9e5326b1d73a9eba25020e1bc3c0431285f137b39d748fcd2c3eb4d9' } },
    { name: 'Quantum Shit', symbol: 'QSHIT', description: 'Just Quantum Shit', mint: 'QSHITmint22', created_at: 1796880042, art: ART('1'), paint: { status: 'queued', place: 69 } },
    { name: 'No Art', symbol: 'NOART', mint: 'NOARTmint33', created_at: 1796880100, art: '<script>', paint: { status: 'none' } },
  ];
}
