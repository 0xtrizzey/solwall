// Must be the first import: web3.js keeps the `fetch` it finds while loading, so
// the switch to demo data has to be in place before that.

const real = globalThis.fetch.bind(globalThis);
export const net: { fetch: typeof fetch } = { fetch: real };
globalThis.fetch = (input, init) => net.fetch(input, init);
