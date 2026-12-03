// Evaluated before the graph: the store size comes from the page URL.
globalThis.BENCH_PRODUCTS = new URLSearchParams(location.search).get('products') ?? undefined;
