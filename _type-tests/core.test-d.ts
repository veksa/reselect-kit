import { expectTypeOf } from 'expect-type';
import { createCachedSelector, createSelector, defaultKeySelector } from '../src/index';
import type { KeySelector, OutputCachedSelector, OutputSelector } from '../src/index';
import { Message, MessageProps, Person, PersonProps, State } from './models';

const persons = (state: State) => state.persons.data;
const messages = (state: State) => state.messages.data;
const personId = (state: State, props: PersonProps) => props.personId;
const messageId = (state: State, props: MessageProps) => props.messageId;

// --- createSelector ------------------------------------------------------------------------------

// a selector over `state` alone takes `state` alone
const personCount = createSelector([persons], (data) => Object.keys(data).length);
expectTypeOf(personCount).parameters.toEqualTypeOf<[State]>();
expectTypeOf(personCount).returns.toEqualTypeOf<number>();

// the combiner receives the input results, in order
createSelector([persons, personId], (data, id) => {
  expectTypeOf(data).toEqualTypeOf<Record<number, Person>>();
  expectTypeOf(id).toEqualTypeOf<number>();
  return data[id];
});

// a parametric input makes the props part of the selector's arguments
const person = createSelector([persons, personId], (data, id) => data[id]);
expectTypeOf(person).parameters.toEqualTypeOf<[State, PersonProps]>();
expectTypeOf(person({} as State, { personId: 1 })).toEqualTypeOf<Person>();

// @ts-expect-error - the props are required
person({} as State);

// @ts-expect-error - and checked against what the inputs declare
person({} as State, { messageId: 1 });

// the props of several inputs are merged into one object
const personOfMessage = createSelector(
  [persons, messages, personId, messageId],
  (people, msgs, pid, mid) => (msgs[mid].personId === pid ? people[pid] : undefined),
);
expectTypeOf(personOfMessage).parameters.toEqualTypeOf<[State, PersonProps & MessageProps]>();

// inputs reading different slices merge their state types
const first = (state: { a: number }) => state.a;
const second = (state: { b: string }) => state.b;
const both = createSelector([first, second], (a, b) => `${a}${b}`);
expectTypeOf(both).parameters.toEqualTypeOf<[{ a: number } & { b: string }]>();

// an empty input list leaves the state open and takes no props
const constant = createSelector([], () => 1);
expectTypeOf(constant).parameters.toEqualTypeOf<[unknown]>();
expectTypeOf(constant).returns.toEqualTypeOf<number>();

// the selector exposes its combiner, inputs and recomputation count
expectTypeOf(person.resultFunc).toEqualTypeOf<
  (data: Record<number, Person>, id: number) => Person
>();
expectTypeOf(person.recomputations).toEqualTypeOf<() => number>();
expectTypeOf(person.keySelector).toEqualTypeOf<KeySelector<State> | undefined>();

// the output type names the inputs and the result
expectTypeOf(person).toEqualTypeOf<OutputSelector<[typeof persons, typeof personId], Person>>();

// options are typed by the result and the state
createSelector([persons, personId], (data, id) => data[id], {
  keySelector: (state, props: PersonProps) => {
    expectTypeOf(state).toEqualTypeOf<State>();
    return props.personId;
  },
  resultEqualityCheck: (a, b) => {
    expectTypeOf(a).toEqualTypeOf<Person>();
    return a.id === b.id;
  },
  cacheLifetime: 10000,
});

createSelector([persons], (data) => data, {
  // @ts-expect-error - the lifetime is a number of milliseconds
  cacheLifetime: '10s',
});

createSelector(
  [persons],
  // @ts-expect-error - the equality check compares results, so its type must match the combiner's
  (data) => Object.keys(data).length,
  { resultEqualityCheck: (a: string, b: string) => a === b },
);

// @ts-expect-error - input selectors are passed as an array
createSelector(persons, personId, (data: Record<number, Person>, id: number) => data[id]);

// @ts-expect-error - the combiner takes the input results
createSelector([persons], (data: string) => data);

// --- createCachedSelector ------------------------------------------------------------------------

// the key selector as a function
const cachedPerson = createCachedSelector(
  [persons, personId],
  (data, id) => data[id],
)((state, props) => props.personId);
expectTypeOf(cachedPerson).parameters.toEqualTypeOf<[State, PersonProps]>();
expectTypeOf(cachedPerson).returns.toEqualTypeOf<Person>();
expectTypeOf(cachedPerson.keySelector).toEqualTypeOf<KeySelector<State>>();
expectTypeOf(cachedPerson).toMatchTypeOf<
  OutputCachedSelector<[typeof persons, typeof personId], Person>
>();

// the key selector in options, with the core options beside it
const cachedByOptions = createCachedSelector(
  [persons, personId],
  (data, id) => data[id],
)({
  keySelector: (state, props) => {
    expectTypeOf(state).toEqualTypeOf<State>();
    expectTypeOf(props).toEqualTypeOf<PersonProps>();
    return props.personId;
  },
  resultEqualityCheck: (a, b) => a.id === b.id,
  cacheLifetime: 10000,
});
expectTypeOf(cachedByOptions).parameters.toEqualTypeOf<[State, PersonProps]>();

// a key selector may add props the inputs do not read: the selector takes both
const messageList = createCachedSelector([messages], (data) => Object.values(data))(
  (state, props: { page: number }) => props.page,
);
expectTypeOf(messageList).parameters.toEqualTypeOf<[State, { page: number }]>();
expectTypeOf(messageList).returns.toEqualTypeOf<Message[]>();

createCachedSelector(
  [persons, personId],
  (data, id) => data[id],
)(
  // @ts-expect-error - a key selector contradicting the inputs' props is rejected
  (state, props: { personId: string }) => props.personId,
);

// the key selector can be built from the inputs
const created = createCachedSelector(
  [persons, personId],
  (data, id) => data[id],
)({
  keySelectorCreator: ({ inputSelectors }) => {
    expectTypeOf(inputSelectors).toEqualTypeOf<[typeof persons, typeof personId]>();
    return (state, props) => props.personId;
  },
});
expectTypeOf(created).parameters.toEqualTypeOf<[State, PersonProps]>();

// inside a generic function, where the state is a type parameter
export function createIdList<RS>(base: (state: RS) => { id: number; count: number }[]) {
  return createCachedSelector([base], (items) =>
    items.filter((item) => item.count > 0).map((item) => item.id),
  )({
    keySelector: defaultKeySelector,
    cacheLifetime: 10000,
  });
}
expectTypeOf(createIdList((state: State) => [])).returns.toEqualTypeOf<number[]>();

// --- deep graphs -----------------------------------------------------------------------------------

// selectors built on selectors keep a flat type rather than carrying the graph
const level1 = createSelector([persons, personId], (data, id) => data[id]);
const level2 = createSelector([level1, messageId], (p, id) => ({ p, id }));
const level3 = createSelector([level2, level1], (a, b) => ({ a, b }));
const level4 = createSelector([level3, level2], (a, b) => ({ a, b }));
const level5 = createSelector([level4, level3], (a, b) => ({ a, b }));
const level6 = createSelector([level5, level4], (a, b) => ({ a, b }));
const level7 = createSelector([level6, level5], (a, b) => ({ a, b }));
const level8 = createSelector([level7, level6], (a, b) => ({ a, b }));
expectTypeOf(level8).parameters.toEqualTypeOf<[State, PersonProps & MessageProps]>();
expectTypeOf(level8({} as State, { personId: 1, messageId: 2 }).b.b.b.p).toEqualTypeOf<Person>();
