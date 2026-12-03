// A large store and a selector graph over it, built the same way for every engine.
export const SIZE = {
  products: Number(globalThis.BENCH_PRODUCTS ?? process.env.PRODUCTS ?? 5000),
  linesPerProduct: 4,
  categories: 50,
  events: Number(process.env.EVENTS ?? 100000),
};

export const makeState = () => {
  const products = {};
  const offers = {};
  const lines = {};
  for (let id = 1; id <= SIZE.products; id++) {
    products[id] = {
      id,
      name: `Product ${id}`,
      categoryId: 1 + (id % SIZE.categories),
      tags: [`t${id % 13}`, `t${id % 17}`],
      description: `Description of product ${id} `.repeat(4),
    };
    offers[id] = { low: id + 0.1, high: id + 0.12, quantity: id % 9, ts: 0 };
  }
  const lineCount = SIZE.products * SIZE.linesPerProduct;
  for (let id = 1; id <= lineCount; id++) {
    lines[id] = { id, productId: 1 + (id % SIZE.products), quantity: 1 + (id % 7) };
  }
  // Ballast: a slice no selector reads, as a real store carries.
  const events = [];
  for (let i = 0; i < SIZE.events; i++)
    events.push({ i, kind: i % 5, at: i * 10, note: `event ${i}` });
  return { products, offers, lines, events, ui: { categoryId: 1 } };
};

/** One store update: a new offer for one product, as an immutable update. */
export const updateState = (state, t) => {
  const productId = 1 + ((t * 7919) % SIZE.products);
  const offer = state.offers[productId];
  return {
    ...state,
    offers: { ...state.offers, [productId]: { ...offer, low: offer.low + 0.001, ts: t } },
  };
};

export const makeSelectors = (E) => {
  const { kit } = E;
  const productProp = kit.createPropSelector().productId();
  const keyByProduct = kit.stringComposeKeySelectors(productProp);

  const offers = (state) => state.offers;
  const products = (state) => state.products;

  const offer = E.cached(
    [offers, (_s, props) => props.productId],
    (all, id) => all[id],
    keyByProduct,
  );
  const range = E.cached([offer], (o) => Math.round((o.high - o.low) * 1e4) / 1e4, keyByProduct);
  const productView = E.cached(
    [(state, props) => state.products[props.productId], offer, range],
    (p, o, r) => ({ name: p.name, low: o.low, high: o.high, range: r }),
    keyByProduct,
  );

  const lineValue = kit
    .createChainSelector(
      kit.createPathSelector((state, props) => state.lines[props.lineId]).productId(),
      E.chainOptions,
    )
    .chain((productId) => kit.createBoundSelector(range, { productId }))
    .build();

  const categoryTotals = E.createSelector([offers, products], (o, p) => {
    const totals = {};
    for (const id in p) totals[p[id].categoryId] = (totals[p[id].categoryId] ?? 0) + o[id].quantity;
    return totals;
  });
  const visibleIds = E.createSelector(
    [products, (state) => state.ui.categoryId],
    (p, categoryId) => {
      const ids = [];
      for (const id in p) if (p[id].categoryId === categoryId) ids.push(Number(id));
      return ids;
    },
  );

  return { productView, range, lineValue, categoryTotals, visibleIds };
};

/** What one render of the whole screen reads: every product row, every line row, two aggregates. */
export const readAll = (S, state) => {
  let sink = 0;
  for (let id = 1; id <= SIZE.products; id++) sink += S.productView(state, { productId: id }).range;
  const lineCount = SIZE.products * SIZE.linesPerProduct;
  for (let id = 1; id <= lineCount; id++) sink += S.lineValue(state, { lineId: id });
  sink += Object.keys(S.categoryTotals(state)).length + S.visibleIds(state).length;
  return sink;
};
