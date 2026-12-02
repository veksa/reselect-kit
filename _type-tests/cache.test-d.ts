import { expectTypeOf } from 'expect-type';
import { initGarbageCollector } from '../src/index';

// the garbage collector initializer takes no arguments
expectTypeOf(initGarbageCollector).toEqualTypeOf<() => void>();
