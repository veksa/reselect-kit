import { createCachedSelector } from '../core/createCachedSelector';
import { createPathSelector } from '../createPathSelector';
import { commonState, Document, State } from '../__testing__/state';
import { isCachedSelector } from '../_helpers/isCachedSelector';

describe('createPathSelector', () => {
  test('should implement basic access to state properties', () => {
    const baseSelector = (state: Partial<State>) => state;
    const pathSelector = createPathSelector(baseSelector);

    type Props = {
      id: number;
    };

    const baseParametricSelector = (state: State, props: Props): Document | undefined => {
      return state.documents[props.id];
    };

    const pathParametricSelector = createPathSelector(baseParametricSelector);

    expect(pathSelector.messages.data[100].text()(commonState)).toEqual('Hello');
    expect(pathSelector.messages.data[300].text()(commonState)).toBeUndefined();
    expect(pathSelector.messages.data[300].text('Default')(commonState)).toBe('Default');

    expect(pathParametricSelector.messageId()(commonState, { id: 111 })).toEqual(100);
    expect(pathParametricSelector.data[0]()(commonState, { id: 111 })).toEqual(1);
    expect(pathParametricSelector.messageId()(commonState, { id: 333 })).toBeUndefined();
    expect(pathParametricSelector.messageId(100500)(commonState, { id: 333 })).toBe(100500);
  });

  test('should handle states typed as interface', () => {
    interface IState {
      name: string;
    }

    const baseSelector = (state: IState) => state;

    const nameSelector = createPathSelector(baseSelector).name();

    expect(nameSelector({ name: 'name' })).toBe('name');
  });

  test('should handle default value for optional param', () => {
    interface IState {
      name?: string;
    }

    const baseSelector = (state: IState) => state;

    const nameSelector = createPathSelector(baseSelector).name('default');

    expect(nameSelector({})).toBe('default');
  });

  describe('default value', () => {
    interface IState {
      a: {
        b: boolean | null;
      };
      c: {
        d?: boolean;
      } | null;
      e?: boolean;
      f: number;
    }

    const state: IState = {
      a: { b: null },
      c: null,
      f: 1,
    };

    const path = createPathSelector((s: IState) => s);

    test('returns undefined for a null leaf without default', () => {
      expect(path.a.b()(state)).toBeUndefined();
    });

    test('returns default for a null leaf', () => {
      expect(path.a.b(false)(state)).toBe(false);
    });

    test('returns undefined when an intermediate value is null', () => {
      expect(path.c.d()(state)).toBeUndefined();
    });

    test('returns default when an intermediate value is null', () => {
      expect(path.c.d(false)(state)).toBe(false);
    });

    test('returns default for an undefined leaf', () => {
      expect(path.e(false)(state)).toBe(false);
    });

    test('returns default when the path runs through a primitive', () => {
      const anyPath = path as any;

      expect(anyPath.f.toFixed()(state)).toBeUndefined();
      expect(anyPath.f.toFixed('x')(state)).toBe('x');
    });

    test('keeps falsy values that are not null or undefined', () => {
      expect(path.f()({ ...state, f: 0 })).toBe(0);
      expect(path.a.b(true)({ ...state, a: { b: false } })).toBe(false);
    });
  });

  test('should forward every argument the base selector declares', () => {
    const baseSelector = (state: State, props: { id: number }, offset: number) => ({
      messageId: (state.documents[props.id]?.messageId ?? 0) + offset,
    });

    const messageIdSelector = createPathSelector(baseSelector).messageId();

    // One and two arguments are dispatched directly; anything else goes through
    // the generic path, which has to pass the whole argument list on.
    expect(messageIdSelector(commonState, { id: 1 }, 1000)).toBe(
      (commonState.documents[1]?.messageId ?? 0) + 1000,
    );
  });

  describe('integration with cached selectors', () => {
    test('should expose keySelector if base selector is cached', () => {
      const personSelector = createCachedSelector(
        [
          (state: State) => state.persons,
          (_state: State, props: { personId: number }) => props.personId,
        ],
        (persons, personId) => persons.data[personId],
      )({
        keySelector: (_state: State, props: { personId: number }) => props.personId,
      });

      const firstNameSelector = createPathSelector(personSelector).firstName();

      if (!isCachedSelector(firstNameSelector)) {
        throw new Error('firstNameSelector should be cached');
      }

      const personId = 1;
      const key = firstNameSelector.keySelector(expect.anything(), {
        personId,
      }) as unknown;

      expect(key).toBe(personId);
    });
  });
});
