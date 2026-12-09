import { module, test } from 'qunit';
import type Store from '@ember-data/store';
import { setupApplicationTest } from '../helpers/index.ts';
import type { TestContext, TestStore } from '../helpers/index.ts';
import FragmentSchemaService from '#src/schema-service.ts';

type Resource = { type: string };

const TITLE = { kind: 'attribute', name: 'title', type: 'string' };

/**
 * A FragmentSchemaService whose underlying schema and store record each
 * lookup they serve, so a test can see what is built and when.
 */
function buildSchemaService(store: TestStore, assert: Assert) {
  const schema = {
    fields({ type }: Resource) {
      assert.step(`fields ${type}`);
      return new Map([['title', TITLE]]);
    },
    resource({ type }: Resource) {
      assert.step(`resource ${type}`);
      return { type };
    },
    attributesDefinitionFor({ type }: Resource) {
      assert.step(`attributesDefinitionFor ${type}`);
      return { title: TITLE };
    },
  };
  const steppingStore = {
    modelFor(type: string) {
      assert.step(`modelFor ${type}`);
      return store.modelFor(type);
    },
  } as unknown as Store;

  return new FragmentSchemaService(steppingStore, schema);
}

module('unit - FragmentSchemaService', function (hooks) {
  setupApplicationTest(hooks);

  let store: TestStore;

  hooks.beforeEach(function (this: TestContext) {
    store = this.owner.lookup('service:store');
  });

  test('merges fragment attributes into each lookup', function (assert: Assert) {
    const service = buildSchemaService(store, assert);
    const person = { type: 'person' };

    assert.true(service.fields(person).has('title'));
    assert.true(service.fields(person).get('name').isFragment);
    assert.true(service.cacheFields(person).get('name').isFragment);
    assert.true(
      service.resource(person).fields.some(({ name }: any) => name === 'name'),
    );
    assert.true(service.attributesDefinitionFor(person).name.isFragment);
    assert.verifySteps([
      'fields person',
      'modelFor person',
      'resource person',
      'attributesDefinitionFor person',
      'modelFor person',
    ]);
  });

  test('builds fields, cache fields and attribute definitions once per type', function (assert: Assert) {
    const service = buildSchemaService(store, assert);
    const person = { type: 'person' };

    const fields = service.fields(person);
    const cacheFields = service.cacheFields(person);
    const attributes = service.attributesDefinitionFor(person);
    assert.verifySteps([
      'fields person',
      'modelFor person',
      'attributesDefinitionFor person',
      'modelFor person',
    ]);

    assert.strictEqual(service.fields(person), fields);
    assert.strictEqual(service.cacheFields(person), cacheFields);
    assert.strictEqual(service.resource(person).cacheFields, cacheFields);
    assert.strictEqual(service.attributesDefinitionFor(person), attributes);
    assert.verifySteps(['resource person']);

    service.fields({ type: 'name' });
    assert.verifySteps(['fields name', 'modelFor name']);
  });
});
