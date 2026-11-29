/* eslint-disable ember/no-observers */
import Model, { attr } from '@ember-data/model';
import JSONAPIAdapter from '@ember-data/adapter/json-api';
import { array } from '#src/attributes/index.ts';
import { FragmentJSONAPISerializer } from '#src/serializer.ts';
import EmberObject, { observer } from '@ember/object';
import { addObserver } from '@ember/object/observers';
import ObjectProxy from '@ember/object/proxy';
import { copy } from '#src/util/copy.ts';
import { module, test, skip } from 'qunit';
import { setupApplicationTest, createClassic } from '../helpers/index.ts';
import Pretender from 'pretender';
import { recordIdentifierFor } from '@ember-data/store';
import ApplicationSerializer from '../../demo-app/serializers/application.ts';
import Lion from '../../demo-app/models/lion.ts';
import Elephant from '../../demo-app/models/elephant.ts';
import type { TestContext, TestStore } from '../helpers/index.ts';
import type { ResponseHandler } from 'pretender';

/** The request object pretender hands to a response handler. */
type FakeRequest = Parameters<ResponseHandler>[0];

let store: TestStore;
let owner: any;
let server: any;

module('integration - Persistence', function (hooks) {
  setupApplicationTest(hooks);

  hooks.beforeEach(function (this: TestContext) {
    owner = this.owner;
    store = owner.lookup('service:store');
    server = new Pretender();
  });

  hooks.afterEach(function (this: TestContext) {
    owner = null;
    server.shutdown();
  });

  test('persisting the owner record changes the fragment state to non-new', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Viserys',
        last: 'Targaryen',
      },
    };

    const person = store.createRecord('person');

    person.set('name', store.createFragment('name', data.name));

    const payload: { person: Record<string, any> } = {
      person: copy(data, true),
    };
    payload.person.id = 3;

    server.post('/people', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    await person.save();
    assert.ok(!person.name.isNew, 'fragments are not new after save');
  });

  test('newly created fragments are not marked as deleted after save', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Viserys',
        last: 'Targaryen',
      },
      addresses: [
        {
          street: '1 Stone Drum',
          city: 'Dragonstone',
          region: 'Crownlands',
          country: 'Westeros',
        },
      ],
    };

    const person = store.createRecord('person');
    person.set('name', store.createFragment('name', data.name));
    person.set('addresses', data.addresses);

    const payload: { person: Record<string, any> } = {
      person: copy(data, true),
    };
    payload.person.id = 3;

    server.post('/people', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    await person.save();

    const name = person.name;
    const addresses = person.addresses;

    assert.ok(!name.isNew, 'fragment is not new after save');
    assert.ok(!name.isDeleted, 'fragment is not deleted after save');
    assert.ok(!name.hasDirtyAttributes, 'fragment is clean after save');

    assert.ok(
      !addresses.isAny('isNew'),
      'fragment array fragments are not new after save',
    );
    assert.ok(
      !addresses.isAny('isDeleted'),
      'fragment array fragments are not deleted after save',
    );
    assert.ok(
      !addresses.isAny('hasDirtyAttributes'),
      'fragment array fragments are clean after save',
    );
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean after save');
    assert.ok(!person.isDeleted, 'owner record is not deleted after save');
  });

  test('persisting the owner record in a clean state maintains clean state', async function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: {
          name: {
            first: 'Tyrion',
            last: 'Lannister',
          },
          addresses: [
            {
              street: '1 Sky Cell',
              city: 'Eyre',
              region: 'Vale of Arryn',
              country: 'Westeros',
            },
          ],
        },
      },
    });

    server.put('/people/1', () => {
      return [200, { 'Content-Type': 'application/json' }, '{}'];
    });

    const person = await store.findRecord('person', 1);
    await person.save();

    const name = person.name;
    const addresses = person.addresses;

    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');
    assert.ok(
      !addresses.isAny('hasDirtyAttributes'),
      'all fragment array fragments are clean',
    );
    assert.ok(!addresses.hasDirtyAttributes, 'fragment array is clean');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
  });

  test('overwrite current state with fragment attributes from the save response', async function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: {
          title: 'Lord',
          name: {
            first: 'Tyrion',
            last: 'Lannister',
          },
        },
      },
    });

    server.put('/people/1', (request: FakeRequest) => {
      const body = JSON.parse(request.requestBody);
      assert.equal(body.person.title, 'modified');
      assert.equal(body.person.name.first, 'modified');
      assert.equal(body.person.name.last, 'modified');
      body.person.id = '1';
      body.person.title = 'Ser';
      body.person.name.first = 'Tywin';
      body.person.name.last = 'Lannister';
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(body),
      ];
    });

    const person = await store.findRecord('person', 1);

    person.set('title', 'modified');
    person.set('name.first', 'modified');
    person.set('name.last', 'modified');
    await person.save();

    assert.equal(person.title, 'Ser', 'use person.title from the response');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');

    const name = person.name;
    assert.equal(
      name.first,
      'Tywin',
      'use person.name.first from the response',
    );
    assert.equal(
      name.last,
      'Lannister',
      'use person.name.last from the response',
    );
    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');
  });

  test('when setting a property to the same value', async function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: {
          title: 'Lord',
          name: {
            first: 'Tyrion',
            last: 'Lannister',
          },
        },
      },
    });

    server.put('/people/1', () => {
      return [204];
    });

    const person = await store.findRecord('person', 1);

    person.set('title', 'titleModified');
    person.set('name.first', 'firstNameModified');
    person.set('name.last', 'lastNameModified');
    await person.save();

    assert.equal(person.title, 'titleModified');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');

    const name = person.name;
    assert.equal(name.first, 'firstNameModified');
    assert.equal(name.last, 'lastNameModified');
    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');

    person.set('title', 'titleModified');
    person.set('name.first', 'firstNameModified');
    person.set('name.last', 'lastNameModified');

    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');
  });

  test('persisting the owner record when a fragment is dirty moves owner record, fragment array, and all fragments into clean state', async function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: {
          name: {
            first: 'Eddard',
            last: 'Stark',
          },
          addresses: [
            {
              street: '1 Great Keep',
              city: 'Winterfell',
              region: 'North',
              country: 'Westeros',
            },
          ],
        },
      },
    });

    server.put('/people/1', () => {
      return [200, { 'Content-Type': 'application/json' }, '{}'];
    });

    const person = await store.findRecord('person', 1);

    const name = person.name;
    const addresses = person.addresses;
    const address = addresses.firstObject;

    name.set('first', 'Arya');
    address.set('street', '1 Godswood');

    await person.save();

    assert.equal(name.first, 'Arya', 'change is persisted');
    assert.equal(
      address.street,
      '1 Godswood',
      'fragment array change is persisted',
    );
    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');
    assert.ok(
      !addresses.isAny('hasDirtyAttributes'),
      'all fragment array fragments are clean',
    );
    assert.ok(!addresses.hasDirtyAttributes, 'fragment array is clean');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
  });

  test('saved fragments have no changed attributes', async function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: {
          name: {
            first: 'Eddard',
            last: 'Stark',
          },
        },
      },
    });

    server.put('/people/1', () => {
      return [200, { 'Content-Type': 'application/json' }, '{}'];
    });

    const person = await store.findRecord('person', 1);

    person.name.set('first', 'Arya');
    await person.save();

    assert.deepEqual(person.name.changedAttributes(), {});
  });

  test('persisting a new owner record moves the owner record, fragment array, and all fragments into clean state', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Daenerys',
        last: 'Targaryen',
      },
      addresses: [
        {
          street: '1 Stone Drum',
          city: 'Dragonstone',
          region: 'Crownlands',
          country: 'Westeros',
        },
      ],
    };

    const person = store.createRecord('person');
    person.set('name', store.createFragment('name', data.name));
    person.set('addresses', data.addresses);

    const payload: { person: Record<string, any> } = {
      person: copy(data, true),
    };
    payload.person.id = 3;

    server.post('/people', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    await person.save();
    const name = person.name;
    const addresses = person.addresses;

    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');
    assert.ok(
      !addresses.isAny('hasDirtyAttributes'),
      'all fragment array fragments are clean',
    );
    assert.ok(!addresses.hasDirtyAttributes, 'fragment array is clean');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
  });

  test('a new record can be persisted with null fragments', async function (this: TestContext, assert: Assert) {
    const person = store.createRecord('person');

    assert.equal(person.name, null, 'fragment property is null');
    assert.equal(person.hobbies, null, 'fragment array property is null');

    const payload = {
      person: {
        id: 1,
      },
    };

    server.post('/people', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    await person.save();
    assert.equal(person.name, null, 'fragment property is still null');
    assert.equal(person.hobbies, null, 'fragment array property is still null');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
  });

  test('the adapter can update fragments on save', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Eddard',
        last: 'Stark',
      },
      addresses: [
        {
          street: '1 Great Keep',
          city: 'Winterfell',
          region: 'North',
          country: 'Westeros',
        },
      ],
    };

    const person = store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    const payload: { person: Record<string, any> } = {
      person: copy(data, true),
    };
    payload.person.id = 1;
    payload.person.name.first = 'Ned';
    payload.person.addresses[0].street = '1 Godswood';

    server.put('/people/1', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    await person.save();
    const name = person.name;
    const addresses = person.addresses;

    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');
    assert.ok(
      !addresses.isAny('hasDirtyAttributes'),
      'all fragment array fragments are clean',
    );
    assert.ok(!addresses.hasDirtyAttributes, 'fragment array is clean');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
    assert.equal(name.first, 'Ned', 'fragment correctly updated');
    assert.equal(
      addresses.firstObject.street,
      '1 Godswood',
      'fragment array fragment correctly updated',
    );
  });

  test('the adapter can set fragments to null on save', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Eddard',
        last: 'Stark',
      },
      addresses: [
        {
          street: '1 Great Keep',
          city: 'Winterfell',
          region: 'North',
          country: 'Westeros',
        },
      ],
    };

    const person = store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    const payload = {
      person: {
        id: 1,
        name: null,
        addresses: null,
      },
    };

    server.put('/people/1', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    assert.equal(person.name.first, 'Eddard', 'fragment initial state');
    assert.equal(
      person.addresses.firstObject.country,
      'Westeros',
      'fragment array initial state',
    );

    await person.save();

    assert.equal(person.name, null, 'fragment correctly updated');
    assert.equal(person.addresses, null, 'fragment array correctly updated');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
  });

  test('the adapter can set fragments from null to a new value on save', async function (this: TestContext, assert: Assert) {
    const person = store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: {
          name: null,
          addresses: null,
        },
      },
    });

    const payload = {
      person: {
        id: 1,
        name: {
          first: 'Eddard',
          last: 'Stark',
        },
        addresses: [
          {
            street: '1 Great Keep',
            city: 'Winterfell',
            region: 'North',
            country: 'Westeros',
          },
        ],
      },
    };

    server.put('/people/1', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    assert.equal(person.name, null, 'fragment initial state');
    assert.equal(person.addresses, null, 'fragment array initial state');

    await person.save();

    assert.equal(person.name.first, 'Eddard', 'fragment correctly updated');
    assert.equal(
      person.addresses.firstObject.country,
      'Westeros',
      'fragment array correctly updated',
    );
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
  });

  test('existing fragments are updated on save', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Eddard',
        last: 'Stark',
      },
      addresses: [
        {
          street: '1 Great Keep',
          city: 'Winterfell',
          region: 'North',
          country: 'Westeros',
        },
      ],
    };

    const payload: { person: Record<string, any> } = {
      person: copy(data, true),
    };

    payload.person.id = 1;
    payload.person.name.first = 'Ned';
    payload.person.addresses[0].street = '1 Godswood';
    payload.person.addresses.unshift({
      street: '1 Red Keep',
      city: 'Kings Landing',
      region: 'Crownlands',
      country: 'Westeros',
    });

    server.post('/people', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    const person = store.createRecord('person');
    const name = store.createFragment('name', copy(data.name));
    const address = store.createFragment('address', copy(data.addresses[0]));

    person.set('name', name);
    person.set('addresses', [address]);

    const addresses = person.addresses;

    await person.save();
    assert.equal(name.first, 'Ned', 'fragment correctly updated');
    assert.equal(
      address.street,
      '1 Red Keep',
      'fragment array fragment correctly updated',
    );
    assert.equal(
      addresses.lastObject.street,
      '1 Godswood',
      'fragment array fragment correctly updated',
    );
    assert.equal(
      addresses.length,
      2,
      'fragment array fragment correctly updated',
    );
  });

  test('the adapter can update fragments on reload', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Brandon',
        last: 'Stark',
      },
      addresses: [
        {
          street: '1 Great Keep',
          city: 'Winterfell',
          region: 'North',
          country: 'Westeros',
        },
      ],
    };

    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    const payload: { person: Record<string, any> } = {
      person: copy(data, true),
    };

    payload.person.id = 1;
    payload.person.name.first = 'Bran';
    payload.person.addresses[0].street = '1 Broken Tower';

    server.get('/people/1', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    const person = await store.findRecord('person', 1);

    // Access values that will change to prime CP cache
    /* eslint-disable @typescript-eslint/no-unused-expressions -- reading each property is what primes it */
    person.name.first;
    person.addresses.firstObject.street;
    /* eslint-enable @typescript-eslint/no-unused-expressions */

    await person.reload();

    const name = person.name;
    const addresses = person.addresses;

    assert.equal(name.first, 'Bran', 'fragment correctly updated');
    assert.equal(
      addresses.firstObject.street,
      '1 Broken Tower',
      'fragment array fragment correctly updated',
    );
  });

  /*
    Currently in certain annoying cases in Ember, including aliases or proxies that are actively observed,
    CPs are consumed as soon as they are changed. If we are not careful, this can cause infinite loops when
    updating existing fragment data
  */
  test('the adapter can update fragments without infinite loops when CPs are eagerly consumed', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Brandon',
        last: 'Stark',
      },
    };

    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    const person = await store.findRecord('person', 1);
    const personProxy = ObjectProxy.create({ content: person });

    addObserver(personProxy, 'name.first', function () {});

    personProxy.get('name.first');

    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    assert.equal(person.name.first, 'Brandon');
  });

  // TODO: The data in the adapter response is not actually changing here, which
  // means that the property actually _shouldn't_ be notified. Doing so requires
  // value diffing of deserialized model data, which means either saving a copy of
  // the data before giving it to the fragment
  skip('fragment array properties are notified on save', async function (assert) {
    // The extra assertion comes from deprecation checking
    // assert.expect(2);

    const data = {
      name: {
        first: 'Eddard',
        last: 'Stark',
      },
      addresses: [
        {
          street: '1 Great Keep',
          city: 'Winterfell',
          region: 'North',
          country: 'Westeros',
        },
      ],
    };

    // eslint-disable-next-line ember/no-classic-classes
    const PersonObserver = EmberObject.extend({
      person: null,
      observer: observer('person.addresses.[]', function () {
        assert.ok(true, 'The array change was observed');
      }),
    });

    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    const payload: { person: Record<string, any> } = {
      person: copy(data, true),
    };
    payload.person.id = 1;

    server.put('/people/1', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    const person = await store.findRecord('person', 1);
    createClassic(PersonObserver, { person: person });
    return person.save();
  });

  test('fragment array properties are notified on reload', async function (this: TestContext, assert: Assert) {
    // different ember versions include deprecation checks that cause this count to change
    // assert.expect(1);
    class Army extends Model {
      @attr('string') declare name: string;
      @array() declare soldiers: any;
    }

    owner.register('model:army', Army);

    const data = {
      name: 'Golden Company',
      soldiers: ['Aegor Rivers', 'Jon Connington', 'Tristan Rivers'],
    };

    // eslint-disable-next-line ember/no-classic-classes
    const ArmyObserver = EmberObject.extend({
      army: null,
      observer: observer('army.soldiers.[]', function (this: { army: any }) {
        assert.equal(
          this.army.soldiers.length,
          2,
          'The array change to was observed',
        );
      }),
    });

    store.push({
      data: {
        type: 'army',
        id: 1,
        attributes: data,
      },
    });

    const payload: { army: Record<string, any> } = {
      army: copy(data, true),
    };
    payload.army.id = 1;
    payload.army.soldiers.shift();

    server.get('/armies/1', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    const army = await store.findRecord('army', 1);
    createClassic(ArmyObserver, { army: army });
    return army.reload();
  });

  test('string array can be rolled back on failed save', async function (this: TestContext, assert: Assert) {
    // assert.expect(3);

    const data = {
      name: 'Golden Company',
      soldiers: ['Aegor Rivers', 'Jon Connington', 'Tristan Rivers'],
    };

    class Army extends Model {
      @attr('string') declare name: string;
      @array() declare soldiers: any;
    }

    owner.register('model:army', Army);

    store.push({
      data: {
        type: 'army',
        id: 1,
        attributes: data,
      },
    });

    server.get('/armies', () => {
      return [500, { 'Content-Type': 'application/json' }];
    });

    const army = await store.findRecord('army', 1);
    const soliders = army.soldiers;
    soliders.pushObject('Lysono Maar');
    soliders.removeObject('Jon Connington');

    assert.deepEqual(soliders.toArray(), [
      'Aegor Rivers',
      'Tristan Rivers',
      'Lysono Maar',
    ]);

    server.put('/armies/1', () => {
      return [400, { 'Content-Type': 'application/json' }];
    });

    await assert.rejects(army.save());

    army.rollbackAttributes();

    assert.deepEqual(soliders.toArray(), [
      'Aegor Rivers',
      'Jon Connington',
      'Tristan Rivers',
    ]);
  });

  test('existing fragments can be rolled back on failed save', async function (this: TestContext, assert: Assert) {
    // assert.expect(3);

    const data = {
      name: {
        first: 'Eddard',
        last: 'Stark',
      },
      addresses: [
        {
          street: '1 Great Keep',
          city: 'Winterfell',
          region: 'North',
          country: 'Westeros',
        },
      ],
    };

    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    server.put('/armies/1', () => {
      return [500, { 'Content-Type': 'application/json' }];
    });

    const mrStark = await store.findRecord('person', 1);

    const name = mrStark.name;
    const address = mrStark.addresses.firstObject;

    name.set('first', 'BadFirstName');
    name.set('last', 'BadLastName');
    address.set('street', 'BadStreet');

    server.put('/people/1', () => {
      return [400, { 'Content-Type': 'application/json' }];
    });

    await assert.rejects(mrStark.save());

    mrStark.rollbackAttributes();

    assert.equal(
      `${name.first} ${name.last}`,
      'Eddard Stark',
      'fragment name rolled back',
    );
    assert.equal(
      address.street,
      '1 Great Keep',
      'fragment array fragment correctly rolled back',
    );
  });

  test('setting an array does not error on save', async function (this: TestContext, assert: Assert) {
    assert.expect(0);
    class Army extends Model {
      @array('string') declare soldiers: any;
    }

    const data = {
      id: 1,
      soldiers: ['Aegor Rivers', 'Jon Connington', 'Tristan Rivers'],
    };
    const payload = {
      army: copy(data, true),
    };
    owner.register('model:army', Army);

    const army = store.createRecord('army');
    server.post('/armies', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });
    army.set('soldiers', ['Aegor Rivers', 'Jon Connington', 'Tristan Rivers']);
    await army.save();
  });

  test('change fragment attributes while save is in-flight', async function (this: TestContext, assert: Assert) {
    store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: {
          name: {
            first: 'Tyrion',
            last: 'Lannister',
          },
          addresses: [
            {
              street: '1 Sky Cell',
              city: 'Eyre',
              region: 'Vale of Arryn',
              country: 'Westeros',
            },
          ],
        },
      },
    });

    server.put('/people/1', () => {
      return [200, { 'Content-Type': 'application/json' }, '{}'];
    });

    const person = await store.findRecord('person', 1);
    const name = person.name;

    // set the value and save
    name.set('first', 'Tywin');
    const savePromise = person.save();

    // change the value while in-flight
    name.set('first', 'Jamie');

    await savePromise;

    assert.equal(name.first, 'Jamie');
    assert.ok(name.hasDirtyAttributes, 'fragment is dirty');
    assert.ok(person.hasDirtyAttributes, 'owner record is dirty');

    // revert to the saved value
    name.set('first', 'Tywin');

    assert.ok(!name.hasDirtyAttributes, 'fragment is clean');
    assert.ok(!person.hasDirtyAttributes, 'owner record is clean');
  });

  test('change fragment value while save is in-flight', async function (this: TestContext, assert: Assert) {
    const data = {
      name: {
        first: 'Eddard',
        last: 'Stark',
      },
      addresses: [
        {
          street: '1 Great Keep',
          city: 'Winterfell',
          region: 'North',
          country: 'Westeros',
        },
      ],
    };

    const person = store.push({
      data: {
        type: 'person',
        id: 1,
        attributes: data,
      },
    });

    const payload = {
      person: {
        id: 1,
        name: null,
      },
    };

    server.put('/people/1', () => {
      return [
        200,
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      ];
    });

    assert.equal(person.name.first, 'Eddard');
    const savePromise = person.save();

    // while save is in-flight, set the fragment
    person.set('name', null);

    assert.equal(person.name, null);
    assert.ok(person.hasDirtyAttributes, 'record is dirty');

    // save response confirms the null value
    await savePromise;

    assert.ok(!person.hasDirtyAttributes, 'record is clean');
  });

  test('initializing a fragment, saving and then updating that fragment', async function (this: TestContext, assert: Assert) {
    const component = store.createRecord('component', {
      id: 10,
      type: 'chart',
      options: {},
    });

    server.post('/components', () => [204]);
    server.put('/components/:id', () => [204]);

    await component.save();

    assert.ok(!component.hasDirtyAttributes, 'component record is not dirty');

    component.options.lastOrder = { products: [] };
    component.options.lastOrder.products.pushObject({ name: 'Light Saber' });

    assert.ok(component.hasDirtyAttributes, 'component record is dirty');

    await component.save();

    assert.ok(
      !component.hasDirtyAttributes,
      'component record is not dirty after save',
    );

    component.options.lastOrder.products.createFragment({ name: 'Baby Yoda' });
    assert.ok(component.hasDirtyAttributes, 'component record is dirty');
  });

  module(
    'fragments on records sideloaded in a save response',
    function (hooks) {
      let person: any;
      let zoo: any;

      hooks.beforeEach(function () {
        person = store.push({
          data: {
            type: 'person',
            id: 1,
            attributes: {
              name: {
                first: 'Eddard',
                last: 'Stark',
                prefixes: [{ name: 'Lord' }, { name: 'Warden' }],
              },
              addresses: [
                {
                  street: '1 Great Keep',
                  city: 'Winterfell',
                  region: 'North',
                  country: 'Westeros',
                },
                {
                  street: '1 Tower of the Hand',
                  city: "King's Landing",
                  region: 'Crownlands',
                  country: 'Westeros',
                },
              ],
            },
          },
        });

        zoo = store.push({
          data: {
            type: 'zoo',
            id: 1,
            attributes: { name: 'Winterfell Kennels' },
            relationships: {
              manager: { data: { type: 'person', id: '1' } },
            },
          },
        });
      });

      function respondWithPerson(personPayload: Record<string, any>) {
        server.put('/zoos/1', () => [
          200,
          { 'Content-Type': 'application/json' },
          JSON.stringify({
            zoo: { id: 1, name: 'Winterfell Kennels', manager: 1 },
            people: [{ id: 1, ...personPayload }],
          }),
        ]);
      }

      test('updates their fragment, nested fragment and fragment array attributes', async function (this: TestContext, assert: Assert) {
        // Read the fragments first, so the save has to update them in place
        const name = person.name;
        const addresses = person.addresses;
        assert.strictEqual(name.first, 'Eddard', 'fragment is loaded');
        assert.strictEqual(addresses.length, 2, 'fragment array is loaded');

        respondWithPerson({
          name: {
            first: 'Ned',
            last: 'Stark',
            prefixes: [{ name: 'Hand of the King' }],
          },
          addresses: [
            {
              street: '1 Godswood',
              city: 'Winterfell',
              region: 'North',
              country: 'Westeros',
            },
          ],
        });

        await zoo.save();

        assert.strictEqual(name.first, 'Ned', 'fragment is updated');
        assert.deepEqual(
          name.prefixes.map((prefix: any) => prefix.name),
          ['Hand of the King'],
          'nested fragment array is updated',
        );
        assert.deepEqual(
          addresses.map((address: any) => address.street),
          ['1 Godswood'],
          'fragment array is updated',
        );
        assert.notOk(person.hasDirtyAttributes, 'sideloaded record is clean');
      });

      test('rolling back a sideloaded record keeps the saved fragments', async function (this: TestContext, assert: Assert) {
        person.addresses.removeObject(person.addresses.objectAt(1));
        person.name.prefixes.removeObject(person.name.prefixes.objectAt(1));

        respondWithPerson({
          name: {
            first: 'Eddard',
            last: 'Stark',
            prefixes: [{ name: 'Lord' }],
          },
          addresses: [
            {
              street: '1 Great Keep',
              city: 'Winterfell',
              region: 'North',
              country: 'Westeros',
            },
          ],
        });

        await zoo.save();

        person.rollbackAttributes();

        assert.deepEqual(
          person.addresses.map((address: any) => address.street),
          ['1 Great Keep'],
          'removed fragment array item is not restored',
        );
        assert.deepEqual(
          person.name.prefixes.map((prefix: any) => prefix.name),
          ['Lord'],
          'removed nested fragment array item is not restored',
        );
      });

      test('keeps a local edit inside a fragment on a sideloaded record', async function (this: TestContext, assert: Assert) {
        person.name.first = 'Ned';

        respondWithPerson({
          name: { first: 'Eddard', last: 'Snow', prefixes: [{ name: 'Lord' }] },
        });

        await zoo.save();

        assert.strictEqual(person.name.first, 'Ned', 'local edit is kept');
        assert.strictEqual(
          person.name.last,
          'Snow',
          'rest of fragment is updated',
        );
        assert.deepEqual(
          person.name.prefixes.map((prefix: any) => prefix.name),
          ['Lord'],
          'nested fragment array is updated',
        );
        assert.ok(person.hasDirtyAttributes, 'sideloaded record is dirty');

        person.rollbackAttributes();

        assert.strictEqual(person.name.first, 'Eddard', 'local edit is undone');
        assert.strictEqual(person.name.last, 'Snow', 'saved value is kept');
        assert.notOk(person.hasDirtyAttributes, 'sideloaded record is clean');
      });

      test('keeps a locally replaced fragment on a sideloaded record', async function (this: TestContext, assert: Assert) {
        person.name = store.createFragment('name', {
          first: 'Jon',
          last: 'Snow',
        });

        respondWithPerson({
          name: { first: 'Eddard', last: 'Stark of Winterfell' },
        });

        await zoo.save();

        assert.strictEqual(person.name.first, 'Jon', 'local fragment is kept');
        assert.ok(person.hasDirtyAttributes, 'sideloaded record is dirty');

        person.rollbackAttributes();

        assert.strictEqual(
          person.name.last,
          'Stark of Winterfell',
          'rolling back restores the saved fragment',
        );
        assert.notOk(person.hasDirtyAttributes, 'sideloaded record is clean');
      });

      test('clears fragments set to null on a sideloaded record', async function (this: TestContext, assert: Assert) {
        respondWithPerson({ name: null, addresses: null });

        await zoo.save();

        assert.strictEqual(person.name, null, 'fragment is cleared');
        assert.strictEqual(person.addresses, null, 'fragment array is cleared');
        assert.notOk(person.hasDirtyAttributes, 'sideloaded record is clean');
      });

      test('loads fragments for a record first seen in the save response', async function (this: TestContext, assert: Assert) {
        server.put('/people/1', () => [
          200,
          { 'Content-Type': 'application/json' },
          JSON.stringify({
            person: { id: 1, name: { first: 'Eddard', last: 'Stark' } },
            zoos: [
              {
                id: 2,
                name: 'Godswood',
                star: { $type: 'lion', name: 'Grey Wind', hasManes: true },
                animals: [
                  { $type: 'elephant', name: 'Hodor', trunkLength: 12 },
                ],
              },
            ],
          }),
        ]);

        await person.save();

        const newZoo = store.peekRecord('zoo', 2);
        const elephant = newZoo.animals.objectAt(0);

        assert.ok(newZoo.star instanceof Lion, 'the star is a lion');
        assert.strictEqual(newZoo.star.name, 'Grey Wind', 'fragment is loaded');
        assert.strictEqual(
          newZoo.animals.length,
          1,
          'fragment array is loaded',
        );
        assert.ok(elephant instanceof Elephant, 'the animal is an elephant');
        assert.strictEqual(elephant.trunkLength, 12, 'with a trunk');
        assert.notOk(newZoo.hasDirtyAttributes, 'sideloaded record is clean');
      });

      // JSON:API forbids this payload, but a server may still send one. The
      // REST serializer would fold the repeated record into `data`, so this
      // uses JSON:API.
      test('the saved record repeated in `included` takes its fragments from there', async function (this: TestContext, assert: Assert) {
        owner.register('adapter:zoo', class extends JSONAPIAdapter {});
        owner.register(
          'serializer:zoo',
          class extends FragmentJSONAPISerializer {},
        );

        store.push({
          data: {
            type: 'zoo',
            id: 1,
            attributes: { star: { $type: 'lion', name: 'Grey Wind' } },
          },
        });
        zoo.star = store.createFragment('lion', { name: 'Summer' });

        server.patch('/zoos/1', () => [
          200,
          { 'Content-Type': 'application/vnd.api+json' },
          JSON.stringify({
            data: {
              type: 'zoos',
              id: '1',
              attributes: { name: 'Winterfell Kennels' },
            },
            included: [
              {
                type: 'zoos',
                id: '1',
                attributes: {
                  city: 'Winterfell',
                  star: { $type: 'lion', name: 'Ghost' },
                },
              },
            ],
          }),
        ]);

        await zoo.save();

        assert.strictEqual(zoo.city, 'Winterfell', 'attribute is updated');
        assert.ok(zoo.star instanceof Lion, 'the star is a lion');
        assert.strictEqual(zoo.star.name, 'Ghost', 'fragment is updated');
        assert.notOk(zoo.hasDirtyAttributes, 'saved record is clean');
      });

      test('a record created by the save and repeated in `included` takes its fragments from there', async function (this: TestContext, assert: Assert) {
        owner.register('adapter:zoo', class extends JSONAPIAdapter {});
        owner.register(
          'serializer:zoo',
          class extends FragmentJSONAPISerializer {},
        );

        const newZoo = store.createRecord('zoo', {
          name: 'Godswood',
          star: store.createFragment('lion', { name: 'Summer' }),
        });

        server.post('/zoos', () => [
          201,
          { 'Content-Type': 'application/vnd.api+json' },
          JSON.stringify({
            data: { type: 'zoos', id: '5', attributes: { name: 'Godswood' } },
            included: [
              {
                type: 'zoos',
                id: '5',
                attributes: {
                  city: 'Winterfell',
                  star: { $type: 'lion', name: 'Ghost' },
                },
              },
            ],
          }),
        ]);

        await newZoo.save();

        assert.strictEqual(newZoo.id, '5', 'the record has its id');
        assert.strictEqual(newZoo.city, 'Winterfell', 'attribute is updated');
        assert.ok(newZoo.star instanceof Lion, 'the star is a lion');
        assert.strictEqual(newZoo.star.name, 'Ghost', 'fragment is updated');
        assert.notOk(newZoo.hasDirtyAttributes, 'saved record is clean');
      });

      test('loads fragments for a local record that `included` matches by lid', async function (this: TestContext, assert: Assert) {
        const bran = store.createRecord('person', {
          name: { first: 'Bran', last: 'Stark' },
        });
        const { lid } = recordIdentifierFor(bran);

        // A server or serializer can tie a sideloaded resource to a record
        // created on the client by giving it that record's lid
        owner.register(
          'serializer:zoo',
          class extends ApplicationSerializer {
            normalizeResponse(
              store: any,
              primaryModelClass: any,
              payload: any,
              id: any,
              requestType: any,
            ): any {
              const document: any = super.normalizeResponse(
                store,
                primaryModelClass,
                payload,
                id,
                requestType,
              );
              for (const resource of document.included) {
                if (resource.type === 'person') {
                  resource.lid = lid;
                }
              }
              return document;
            }
          },
        );

        server.put('/zoos/1', () => [
          200,
          { 'Content-Type': 'application/json' },
          JSON.stringify({
            zoo: { id: 1, name: 'Winterfell Kennels' },
            people: [
              {
                id: 9,
                nickName: 'Bran the Broken',
                name: { first: 'Brandon', last: 'Stark' },
              },
            ],
          }),
        ]);

        await zoo.save();

        assert.strictEqual(bran.id, '9', 'the local record has its id');
        assert.strictEqual(
          bran.nickName,
          'Bran the Broken',
          'attribute is updated',
        );
        assert.strictEqual(bran.name.first, 'Brandon', 'fragment is updated');
      });
    },
  );
});
