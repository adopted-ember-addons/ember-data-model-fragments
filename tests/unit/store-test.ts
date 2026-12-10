import { schedule } from '@ember/runloop';
import { module, test } from 'qunit';
import { setupApplicationTest } from '../helpers/index.ts';
import type { TestContext, TestStore } from '../helpers/index.ts';
import Name from '../../demo-app/models/name.ts';
import JSONSerializer from '@ember-data/serializer/json';
import Person from '../../demo-app/models/person.ts';
import { fragmentArray } from '#src/attributes/index.ts';
import { recordIdentifierFor } from '@ember-data/store';

let store: TestStore;
let owner: any;

module('unit - `DS.Store`', function (hooks) {
  setupApplicationTest(hooks);

  hooks.beforeEach(function (this: TestContext) {
    owner = this.owner;
    store = owner.lookup('service:store');
  });

  hooks.afterEach(function (this: TestContext) {
    owner = null;
  });

  test('a fragment can be created that starts in a dirty state', function (this: TestContext, assert: Assert) {
    const address = store.createFragment('name');

    assert.ok(address instanceof Name, 'fragment is correct type');
    assert.ok(address.hasDirtyAttributes, 'fragment starts in dirty state');
  });

  test('createFragment applies provided values even when defaults exist', function (this: TestContext, assert: Assert) {
    class PersonWithDefaultName extends Person {
      @fragmentArray('name', {
        defaultValue: [{ first: 'Default', last: 'Name' }],
      })
      declare names: any;
    }

    owner.register('model:person-with-default-name', PersonWithDefaultName);

    const person = store.createRecord('person-with-default-name');
    const name = store.createFragment('name', {
      first: 'Arya',
      last: 'Stark',
    });
    const arrayFragment = person.names.createFragment({
      first: 'Sansa',
      last: 'Stark',
    });

    assert.strictEqual(name.first, 'Arya', 'explicit fragment props win');
    assert.strictEqual(
      name.last,
      'Stark',
      'explicit fragment props are applied',
    );
    assert.strictEqual(
      arrayFragment.first,
      'Sansa',
      'fragment array createFragment applies explicit props',
    );
    assert.strictEqual(
      arrayFragment.last,
      'Stark',
      'fragment array createFragment applies all explicit props',
    );
  });

  test('attempting to create a fragment type that does not inherit from `MF.Fragment` throws an error', function (this: TestContext, assert: Assert) {
    assert.expectAssertion(() => {
      store.createFragment('person');
    }, "The 'person' model must be a subclass of MF.Fragment");
  });

  test('the store has an `isFragment` method', function (this: TestContext, assert: Assert) {
    assert.ok(store.isFragment('name'), 'a fragment should return true');
    assert.notOk(store.isFragment('person'), 'a model should return false');
  });

  test('fragments do NOT fall back to the application serializer', function (this: TestContext, assert: Assert) {
    // Regression: previously the addon overrode `serializerFor` so fragment
    // models never resolved to `serializer:application`. That override was
    // dropped in the 4.13/5.x compatibility work, which made fragment
    // deserialization on ember-data 4.12 break when the app's application
    // serializer was JSON:API (the FragmentTransform pipeline asserts that
    // the resolved fragment serializer is not a `JSONAPISerializer`).
    //
    // Fragment serializers should always resolve to a `JSONSerializer`-based
    // serializer (FragmentSerializer by default), not `serializer:application`.
    const fragmentSerializer = store.serializerFor('name');
    const applicationSerializer = store.serializerFor('application');

    assert.notStrictEqual(
      fragmentSerializer,
      applicationSerializer,
      'fragment serializer is not the application serializer',
    );
    assert.ok(
      fragmentSerializer instanceof JSONSerializer,
      'fragment serializer is a JSONSerializer (not REST or JSON:API)',
    );
  });

  test('a per-fragment serializer registration wins over the default fallback', function (this: TestContext, assert: Assert) {
    class CustomNameSerializer extends JSONSerializer {}
    owner.register('serializer:name', CustomNameSerializer);

    assert.ok(
      store.serializerFor('name') instanceof CustomNameSerializer,
      'app-provided serializer:name is used',
    );
  });

  test('a serializer:-fragment registration overrides the default fragment fallback for all fragments', function (this: TestContext, assert: Assert) {
    class GlobalFragmentSerializer extends JSONSerializer {}
    owner.register('serializer:-fragment', GlobalFragmentSerializer);

    assert.ok(
      store.serializerFor('name') instanceof GlobalFragmentSerializer,
      'serializer:-fragment is used as the global fragment fallback',
    );
  });

  test('the application serializer can be looked up', function (this: TestContext, assert: Assert) {
    assert.ok(
      store.serializerFor('application') instanceof JSONSerializer,
      'application serializer can still be looked up',
    );
  });

  test('the default serializer can be looked up', function (this: TestContext, assert: Assert) {
    assert.ok(
      store.serializerFor('-default') instanceof JSONSerializer,
      'default serializer can still be looked up',
    );
  });

  test('pushPayload deserializes fragments end-to-end with the default REST application serializer', function (this: TestContext, assert: Assert) {
    // Sanity: with the default dummy app setup (FragmentRESTSerializer as
    // application serializer, no per-fragment overrides), pushing a record
    // with fragments should round-trip through the fragment transform
    // pipeline using the bundled FragmentSerializer.
    store.pushPayload('person', {
      person: {
        id: '42',
        title: 'Lord',
        name: { first: 'Eddard', last: 'Stark' },
        addresses: [{ street: '1 Castle Black', city: 'Winterfell' }],
      },
    });

    const person = store.peekRecord('person', 42);
    assert.ok(person, 'person was pushed');
    assert.ok(person.name instanceof Name, 'fragment is a Name');
    assert.strictEqual(person.name.first, 'Eddard', 'fragment attr');
    assert.strictEqual(person.addresses.length, 1, 'fragmentArray length');
    assert.strictEqual(
      person.addresses.objectAt(0).city,
      'Winterfell',
      'fragmentArray entry',
    );
  });

  test('push loads fragments from `included` when `data` is null', function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: '1',
        attributes: { name: { first: 'Eddard', last: 'Stark' } },
      },
    });

    store.push({
      data: null,
      included: [
        {
          type: 'person',
          id: '1',
          attributes: { name: { first: 'Ned', last: 'Stark' } },
        },
        {
          type: 'person',
          id: '2',
          attributes: {
            name: { first: 'Catelyn', last: 'Stark' },
            addresses: [{ street: '1 Great Keep', city: 'Winterfell' }],
          },
        },
      ],
    });

    const ned = store.peekRecord('person', 1);
    const catelyn = store.peekRecord('person', 2);

    assert.strictEqual(ned.name.first, 'Ned', 'fragment is updated');
    assert.notOk(ned.hasDirtyAttributes, 'updated record is clean');
    assert.strictEqual(catelyn.name.first, 'Catelyn', 'fragment is loaded');
    assert.deepEqual(
      catelyn.addresses.map((address: any) => address.street),
      ['1 Great Keep'],
      'fragment array is loaded',
    );
    assert.notOk(catelyn.hasDirtyAttributes, 'new record is clean');
  });

  test('push loads fragments for a local record matched by lid', function (this: TestContext, assert: Assert) {
    const person = store.createRecord('person', {
      name: { first: 'Bran', last: 'Stark' },
    });
    const { lid } = recordIdentifierFor(person);

    store.push({
      data: {
        type: 'person',
        id: '9',
        lid,
        attributes: {
          nickName: 'Bran the Broken',
          name: { first: 'Brandon', last: 'Stark' },
        },
      },
    });

    assert.strictEqual(person.id, '9', 'the record has its id');
    assert.strictEqual(person.nickName, 'Bran the Broken', 'attribute is set');
    assert.strictEqual(person.name.first, 'Brandon', 'fragment is updated');
  });

  // JSON:API forbids repeating a primary resource in `included`, but a server
  // may still send one.
  test('push merges fragments like attributes for a record in both `data` and `included`', function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: '1',
        attributes: {
          nickName: 'Ned',
          name: { first: 'Eddard', last: 'Stark' },
          names: [{ first: 'Ned', last: 'Stark' }],
        },
      },
      included: [
        {
          type: 'person',
          id: '1',
          attributes: {
            nickName: 'Lord Stark',
            name: { first: 'Ned', last: 'Stark' },
            addresses: [{ street: '1 Great Keep', city: 'Winterfell' }],
          },
        },
      ],
    });

    const person = store.peekRecord('person', 1);

    assert.strictEqual(person.nickName, 'Ned', 'attribute is from `data`');
    assert.strictEqual(person.name.first, 'Eddard', 'fragment is from `data`');
    assert.deepEqual(
      person.names.map((name: any) => name.first),
      ['Ned'],
      'fragment only in `data` is kept',
    );
    assert.deepEqual(
      person.addresses.map((address: any) => address.street),
      ['1 Great Keep'],
      'fragment only in `included` is kept',
    );
    assert.notOk(person.hasDirtyAttributes, 'record is clean');
  });

  test('unloadAll destroys fragments', function (this: TestContext, assert: Assert) {
    const person = store.createRecord('person', {
      name: {
        first: 'Catelyn',
        last: 'Stark',
      },
    });
    const name = person.name;

    store.unloadAll();

    schedule('destroy', () => {
      assert.ok(person.isDestroying, 'the model is being destroyed');
      assert.ok(name.isDestroying, 'the fragment is being destroyed');
    });
  });
});
