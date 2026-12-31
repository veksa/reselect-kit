import { createSelector } from '../core/createSelector';
import { createCachedSelector } from '../core/createCachedSelector';
import { commonState, Person, State } from '../__testing__/state';
import { createBoundSelector } from '../createBoundSelector';
import { createStructuredSelector } from '../createStructuredSelector';
import { NamedSelector } from '../types';
import { createPropSelector } from '../createPropSelector';
import { isComposedKeySelector } from '../keys/createKeySelectorComposer';
import { stringComposeKeySelectors } from '../keys/stringComposeKeySelectors';
import { arrayComposeKeySelectors } from '../keys/arrayComposeKeySelectors';
import { isCachedSelector } from '../_helpers/isCachedSelector';
import { defaultKeySelector } from '../keys/defaultKeySelector';

vi.mock('../debug/debug', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isDebugMode: vi.fn(() => true),
}));

describe('createBoundSelector', () => {
  const personSelector = (state: State, props: { personId: number }) =>
    state.persons.data[props.personId];
  const messageSelector = (state: State, props: { messageId: number }) =>
    state.messages.data[props.messageId];

  const personAndMessageSelector = createStructuredSelector({
    person: personSelector,
    message: messageSelector,
  });

  test('should implement binding to partial props', () => {
    const marryAndMessageSelector = createBoundSelector(personAndMessageSelector, {
      personId: 1,
    });

    const marryAndMessage = marryAndMessageSelector(commonState, {
      messageId: 100,
    });

    expect(marryAndMessage.person.firstName).toBe('Marry');
    expect(marryAndMessage.message.text).toBe('Hello');

    const personAndHelloSelector = createBoundSelector(personAndMessageSelector, {
      messageId: 100,
    });

    const personAndHello = personAndHelloSelector(commonState, {
      personId: 1,
    });

    expect(personAndHello.person.firstName).toBe('Marry');
    expect(personAndHello.message.text).toBe('Hello');
  });

  test('should implement binding to full props', () => {
    const marryAndHelloSelector = createBoundSelector(personAndMessageSelector, {
      personId: 1,
      messageId: 100,
    });

    const marryAndHello = marryAndHelloSelector(commonState);

    expect(marryAndHello.person.firstName).toBe('Marry');
    expect(marryAndHello.message.text).toBe('Hello');
  });

  test('should not support binding of optional values to non-optional props', () => {
    type Props = {
      first: string;
      second?: string;
    };

    type WrongProps = {
      first?: string;
    };

    const wrongProps: WrongProps = {};

    const selector = (state: State, props: Props) => JSON.stringify(state) + JSON.stringify(props);

    const boundSelector: never = createBoundSelector(selector, wrongProps);

    // @ts-expect-error
    boundSelector(commonState, {});
  });

  test('should support binding of non-optional values to optional props', () => {
    type Props = {
      first: string;
      second?: string;
    };

    type RightProps = {
      second: string;
    };

    const rightProps: RightProps = {
      second: 'second',
    };

    const selector = (state: State, props: Props) => JSON.stringify(state) + JSON.stringify(props);

    const boundSelector = createBoundSelector(selector, rightProps);

    expect(boundSelector(commonState, { first: 'first' })).toBeDefined();
  });

  test('should generate selector name', () => {
    const marrySelector = createBoundSelector(personSelector, {
      personId: 1,
    });
    expect(marrySelector.selectorName).toMatchInlineSnapshot(`"personSelector (personId -> [*])"`);

    const helloSelector = createBoundSelector(messageSelector, {
      messageId: 100,
    });
    expect(helloSelector.selectorName).toMatchInlineSnapshot(
      `"messageSelector (messageId -> [*])"`,
    );

    const personAndMessageNamedSelector = createStructuredSelector({
      person: personSelector,
      message: messageSelector,
    });
    (personAndMessageNamedSelector as NamedSelector<unknown, unknown, [unknown]>).selectorName =
      'personAndMessageNamedSelector';

    const marryAndHelloSelector = createBoundSelector(personAndMessageNamedSelector, {
      personId: 1,
      messageId: 100,
    });

    expect(marryAndHelloSelector.selectorName).toMatchInlineSnapshot(
      `"personAndMessageNamedSelector (personId,messageId -> [*],[*])"`,
    );
  });

  describe('integration with cached selectors', () => {
    const fullNameCachedSelector = createCachedSelector(
      [personSelector],
      ({ firstName = '', secondName = '' }) => `${firstName} ${secondName}`,
    )((_state, props) => props.personId);

    test('should bind the key selector of dependency', () => {
      const marrySelector = createBoundSelector(fullNameCachedSelector, {
        personId: 1,
      });

      if (!isCachedSelector(marrySelector)) {
        throw new Error('marrySelector should be cached');
      }

      const key = marrySelector.keySelector(commonState, expect.anything()) as unknown;
      expect(key).toBe(1);
    });

    test('should return key without keys which selectors are bounded', () => {
      const firstPropSelector = createPropSelector<{
        value1: number;
      }>().value1();
      const secondPropSelector = createPropSelector<{
        value2: number;
      }>().value2();
      const thirdPropSelector = createPropSelector<{
        value3: number;
      }>().value3();
      const fourthPropSelector = createPropSelector<{
        value4: number;
      }>().value4();

      const selector = createCachedSelector([], () => {})({
        keySelector: stringComposeKeySelectors(
          firstPropSelector,
          secondPropSelector,
          thirdPropSelector,
          fourthPropSelector,
        ),
      });

      const boundSelector = createBoundSelector(selector, {
        value1: 1,
        value4: 4,
      });

      if (!isCachedSelector(boundSelector)) {
        throw new Error('selector should be cached');
      }

      const { keySelector } = boundSelector;

      const key = keySelector(commonState, {
        value2: 2,
        value3: 3,
      }) as unknown;

      expect(key).toBe('2:3');
    });
  });

  test('should return default key selector if all selectors are bounded', () => {
    const firstPropSelector = createPropSelector<{ value1: number }>().value1();
    const secondPropSelector = createPropSelector<{
      value2: number;
    }>().value2();

    const selector = createCachedSelector([], () => {})({
      keySelector: stringComposeKeySelectors(firstPropSelector, secondPropSelector),
    });

    const boundSelector = createBoundSelector(selector, {
      value1: 1,
      value2: 2,
    });

    if (!isCachedSelector(boundSelector)) {
      throw new Error('selector should be cached');
    }

    const { keySelector } = boundSelector;

    expect(keySelector).toBe(defaultKeySelector);
  });

  test('should exclude default key selector from result key selector', () => {
    const firstPropSelector = createPropSelector<{ value1: number }>().value1();
    const secondPropSelector = createPropSelector<{
      value2: number;
    }>().value2();
    const thirdPropSelector = createPropSelector<{
      value3: number;
    }>().value3();

    const selector = createCachedSelector([], () => {})({
      keySelector: stringComposeKeySelectors(
        firstPropSelector,
        secondPropSelector,
        thirdPropSelector,
        defaultKeySelector,
      ),
    });

    // `value3` is bound, so it drops out of the composed key alongside the
    // default one, leaving the two props the key still reads.
    const boundSelector = createBoundSelector(selector, {
      value3: 3,
    });

    if (!isCachedSelector(boundSelector)) {
      throw new Error('selector should be cached');
    }

    const { keySelector } = boundSelector;

    const key = keySelector(commonState, {
      value1: 1,
      value2: 2,
    }) as unknown;

    expect(key).toBe('1:2');
  });

  test('should return not composed key selector if result key sector has only one dependency', () => {
    const firstPropSelector = createPropSelector<{ value1: number }>().value1();
    const secondPropSelector = createPropSelector<{
      value2: number;
    }>().value2();

    const selector = createCachedSelector([], () => {})({
      keySelector: stringComposeKeySelectors(firstPropSelector, secondPropSelector),
    });

    const boundSelector = createBoundSelector(selector, {
      value1: 1,
    });

    if (!isCachedSelector(boundSelector)) {
      throw new Error('selector should be cached');
    }

    const { keySelector } = boundSelector;

    expect(isComposedKeySelector(keySelector)).toBeFalsy();
  });

  test('should return composed key selector if result key selector has more than one dependency', () => {
    const firstPropSelector = createPropSelector<{ value1: number }>().value1();
    const secondPropSelector = createPropSelector<{
      value2: number;
    }>().value2();
    const thirdPropSelector = createPropSelector<{ value3: number }>().value3();

    const selector = createCachedSelector([], () => {})({
      keySelector: stringComposeKeySelectors(
        firstPropSelector,
        secondPropSelector,
        thirdPropSelector,
      ),
    });

    const boundSelector = createBoundSelector(selector, {
      value1: 1,
    });

    if (!isCachedSelector(boundSelector)) {
      throw new Error('selector should be cached');
    }

    const { keySelector } = boundSelector;

    expect(isComposedKeySelector(keySelector)).toBeTruthy();
  });

  test('should compose the remaining key selectors with the configured composer', () => {
    const firstPropSelector = createPropSelector<{ value1: number }>().value1();
    const secondPropSelector = createPropSelector<{ value2: number }>().value2();
    const thirdPropSelector = createPropSelector<{ value3: number }>().value3();

    const selector = createCachedSelector([], () => {})({
      keySelector: stringComposeKeySelectors(
        firstPropSelector,
        secondPropSelector,
        thirdPropSelector,
      ),
    });

    const boundSelector = createBoundSelector(
      selector,
      { value1: 1 },
      { keySelectorComposer: arrayComposeKeySelectors },
    );

    if (!isCachedSelector(boundSelector)) {
      throw new Error('selector should be cached');
    }

    const key = boundSelector.keySelector(commonState, {
      value2: 2,
      value3: 3,
    }) as unknown;

    // The default composer would have joined these into '2:3'.
    expect(key).toEqual([2, 3]);
  });

  test('should apply the binding through the configured strategy', () => {
    const bindingStrategy = vi.fn(
      (
        baseSelector: (state: State, props: { personId: number }) => Person,
        binding: { personId: number },
      ) =>
        (state: State) =>
          baseSelector(state, binding),
    );

    const marrySelector = createBoundSelector(personSelector, { personId: 1 }, { bindingStrategy });

    expect(bindingStrategy).toHaveBeenCalledTimes(1);
    expect(marrySelector(commonState).firstName).toBe('Marry');
  });

  test('should restore the caller props when the base selector throws', () => {
    const failing = (_state: State, _props: { personId: number; messageId: number }): never => {
      throw new Error('boom');
    };

    const singleKeyBound = createBoundSelector(failing, { personId: 1 });
    const singleKeyProps = { messageId: 100 };

    expect(() => singleKeyBound(commonState, singleKeyProps)).toThrow('boom');
    expect(singleKeyProps).toEqual({ messageId: 100 });

    const multiKeyFailing = (
      _state: State,
      _props: { personId: number; messageId: number; extra: number },
    ): never => {
      throw new Error('boom');
    };

    const multiKeyBound = createBoundSelector(multiKeyFailing, { personId: 1, messageId: 100 });
    const multiKeyProps = { extra: 7 };

    expect(() => multiKeyBound(commonState, multiKeyProps)).toThrow('boom');
    expect(multiKeyProps).toEqual({ extra: 7 });
  });

  test('should leave the caller props untouched when the binding is already applied', () => {
    const marryAndMessageSelector = createBoundSelector(personAndMessageSelector, {
      personId: 1,
    });

    // The bound key is already present with the bound value, so there is nothing
    // to save and nothing to restore.
    const props = { personId: 1, messageId: 100 };
    const marryAndMessage = marryAndMessageSelector(commonState, props);

    expect(marryAndMessage.person.firstName).toBe('Marry');
    expect(props).toEqual({ personId: 1, messageId: 100 });
  });

  test('should bound exotic key selector without exclude', () => {
    const firstPropSelector = (_state: State, props: { value1: number }) => props.value1;
    const secondPropSelector = (_state: State, props: { value2: number }) => props.value2;
    const thirdPropSelector = (_state: State, props: { value3: number }) => props.value3;

    const selector = createCachedSelector(
      [firstPropSelector, secondPropSelector, thirdPropSelector],
      () => {},
    )({
      keySelector: stringComposeKeySelectors(
        firstPropSelector,
        secondPropSelector,
        thirdPropSelector,
      ),
    });

    const boundSelector = createBoundSelector(selector, {
      value1: 1,
      value3: 3,
    });

    if (!isCachedSelector(boundSelector)) {
      throw new Error('selector should be cached');
    }

    const { keySelector } = boundSelector;

    const key = keySelector(commonState, {
      value1: 10,
      value2: 20,
      value3: 30,
    }) as unknown;

    expect(key).toBe('1:20:3');
  });
});

describe('createBoundSelector over props keyed by reference', () => {
  type Props = { id: number; tag?: string } & Record<string, unknown>;

  const makeBase = () =>
    createSelector(
      [(_: unknown, props: Props) => props.id, (_: unknown, props: Props) => props.tag],
      (id, tag) => ({ id, tag }),
    );

  const bigProps = () => {
    const props: Record<string, unknown> = { tag: 'x' };
    for (let i = 0; i < 20; i++) props[`k${i}`] = i;
    return props;
  };

  test('gives each binding its own result over the same large props object', () => {
    const base = makeBase();
    const one = createBoundSelector(base, { id: 1 });
    const two = createBoundSelector(base, { id: 2 });
    const props = bigProps();
    const state = {};

    expect(one(state, props as never).id).toBe(1);
    expect(two(state, props as never).id).toBe(2);
    expect(one(state, props as never).id).toBe(1);
    expect(props).toEqual(bigProps());
  });

  test('gives each binding its own result over the same class instance', () => {
    class Row {
      tag = 'x';
      get label() {
        return `row ${this.tag}`;
      }
    }
    const base = createSelector(
      [
        (_: unknown, props: { id: number; label: string }) => props.id,
        (_: unknown, props: { id: number; label: string }) => props.label,
      ],
      (id, label) => ({ id, label }),
    );
    const one = createBoundSelector(base, { id: 1 });
    const two = createBoundSelector(base, { id: 2 });
    const row = new Row();
    const state = {};

    expect(one(state, row as never)).toEqual({ id: 1, label: 'row x' });
    expect(two(state, row as never)).toEqual({ id: 2, label: 'row x' });
    expect(Object.keys(row)).toEqual(['tag']);
  });

  test('copies large props for a binding of several keys too', () => {
    const base = makeBase();
    const one = createBoundSelector(base, { id: 1, tag: 'a' });
    const two = createBoundSelector(base, { id: 2, tag: 'b' });
    const props = bigProps();
    const state = {};

    expect(one(state, props as never)).toEqual({ id: 1, tag: 'a' });
    expect(two(state, props as never)).toEqual({ id: 2, tag: 'b' });
    expect(props).toEqual(bigProps());
  });
});
