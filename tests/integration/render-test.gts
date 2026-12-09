import { module, test } from 'qunit';
import { setupRenderingTest } from '../helpers/index.ts';
import type { TestContext, TestStore } from '../helpers/index.ts';
import { render, settled } from '@ember/test-helpers';
import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import Pretender from 'pretender';

module('Integration | Rendering', function (hooks) {
  setupRenderingTest(hooks);

  let store: TestStore;
  let server: any;

  hooks.beforeEach(function (this: TestContext) {
    store = this.owner.lookup('service:store');
    server = new Pretender();
  });

  hooks.afterEach(function (this: TestContext) {
    server.shutdown();
  });

  test('construct fragments without autotracking.mutation-after-consumption error', async function (this: TestContext, assert: Assert) {
    class PersonComponent extends Component<{
      Blocks: { default: [person: any] };
    }> {
      person = store.createRecord('person', {
        name: {
          first: 'Tyrion',
          last: 'Lannister',
        },
        titles: ['Hand of the King', 'Master of Coin'],
      });

      <template>{{yield this.person}}</template>
    }

    // A class declaration rather than an expression: decorators are not
    // allowed in class expressions.
    class State {
      @tracked show = false;
    }
    const state = new State();

    await render(
      <template>
        {{#if state.show}}
          <PersonComponent as |person|>
            <h3 data-name>{{person.name.first}} {{person.name.last}}</h3>
            <ul>
              {{#each person.titles as |title idx|}}
                <li data-title="{{idx}}">{{title}}</li>
              {{/each}}
            </ul>
          </PersonComponent>
        {{/if}}
      </template>,
    );

    assert.dom().hasNoText();

    state.show = true;
    await settled();

    assert.dom('[data-name]').hasText('Tyrion Lannister');
    assert.dom('[data-title]').exists({ count: 2 });
    assert.dom('[data-title="0"]').hasText('Hand of the King');
    assert.dom('[data-title="1"]').hasText('Master of Coin');
  });

  test('construct fragments with nested fragments without autotracking.mutation-after-consumption error', async function (this: TestContext, assert: Assert) {
    class UserComponent extends Component<{
      Blocks: { default: [user: any] };
    }> {
      user = store.createRecord('user', {
        orders: [
          {
            amount: '799.98',
            products: [
              { name: 'Tears of Lys', price: '499.99' },
              { name: 'The Strangler', price: '299.99' },
            ],
          },
          {
            amount: '9.99',
            products: [{ name: 'Milk of the Poppy', price: '9.99' }],
            product: { name: 'Sweetsleep', price: '19.99' },
          },
        ],
      });

      <template>{{yield this.user}}</template>
    }

    // A class declaration rather than an expression: decorators are not
    // allowed in class expressions.
    class State {
      @tracked show = false;
    }
    const state = new State();

    await render(
      <template>
        {{#if state.show}}
          <UserComponent as |user|>
            {{#each user.orders as |order orderIdx|}}
              <div data-order="{{orderIdx}}">
                <ul>
                  {{#each order.products as |product|}}
                    <li data-product>{{product.name}}: {{product.price}}</li>
                  {{/each}}
                </ul>
                {{#if order.product}}
                  <p data-single-product>{{order.product.name}}:
                    {{order.product.price}}</p>
                {{/if}}
              </div>
            {{/each}}
          </UserComponent>
        {{/if}}
      </template>,
    );

    state.show = true;
    await settled();

    assert.dom('[data-order="0"] [data-product]').exists({ count: 2 });
    assert
      .dom('[data-order="0"] [data-product]:nth-child(1)')
      .hasText('Tears of Lys: 499.99');
    assert
      .dom('[data-order="0"] [data-product]:nth-child(2)')
      .hasText('The Strangler: 299.99');
    assert.dom('[data-order="0"] [data-single-product]').doesNotExist();
    assert.dom('[data-order="1"] [data-product]').exists({ count: 1 });
    assert
      .dom('[data-order="1"] [data-product]')
      .hasText('Milk of the Poppy: 9.99');
    assert
      .dom('[data-order="1"] [data-single-product]')
      .hasText('Sweetsleep: 19.99');
  });

  test('fragment array computed property', async function (this: TestContext, assert: Assert) {
    class OrderListComponent extends Component<{ Args: { order: any } }> {
      get productsByPrice() {
        const { order } = this.args;
        return order.products.sortBy('price');
      }

      <template>
        <ul>
          {{#each this.productsByPrice as |product idx|}}
            <li data-product="{{idx}}">{{product.name}}: {{product.price}}</li>
          {{/each}}
        </ul>
      </template>
    }

    const order = store.createRecord('order');

    await render(<template><OrderListComponent @order={{order}} /></template>);

    assert.dom('[data-product]').doesNotExist();

    order.products.createFragment({
      name: 'Tears of Lys',
      price: '499.99',
    });
    await settled();

    assert.dom('[data-product]').exists({ count: 1 });
    assert.dom('[data-product="0"]').hasText('Tears of Lys: 499.99');

    order.products.createFragment({
      name: 'The Strangler',
      price: '299.99',
    });
    await settled();

    assert.dom('[data-product]').exists({ count: 2 });
    assert.dom('[data-product="0"]').hasText('The Strangler: 299.99');
    assert.dom('[data-product="1"]').hasText('Tears of Lys: 499.99');
  });

  test('fragment array data pushed', async function (this: TestContext, assert: Assert) {
    const order = store.createRecord('order', { id: 'an-id' });

    await render(
      <template>
        Orders
        <ul>
          {{#each order.products as |product idx|}}
            <li data-product="{{idx}}">{{product.name}}: {{product.price}}</li>
          {{/each}}
        </ul>
      </template>,
    );

    assert.dom('[data-product]').doesNotExist();

    store.push({
      data: [
        {
          id: order.id,
          type: 'order',
          attributes: {
            products: [
              {
                name: 'Tears of Lys',
                price: '499.99',
              },
            ],
          },
          relationships: {},
        },
      ],
    });

    await settled();

    assert.dom('[data-product]').exists({ count: 1 });
    assert.dom('[data-product="0"]').hasText('Tears of Lys: 499.99');

    store.push({
      data: [
        {
          id: order.id,
          type: 'order',
          attributes: {
            products: [
              {
                name: 'The Strangler',
                price: '299.99',
              },
              {
                name: 'Tears of Lys',
                price: '499.99',
              },
            ],
          },
          relationships: {},
        },
      ],
    });

    await settled();

    assert.dom('[data-product]').exists({ count: 2 });
    assert.dom('[data-product="0"]').hasText('The Strangler: 299.99');
    assert.dom('[data-product="1"]').hasText('Tears of Lys: 499.99');

    store.push({
      data: [
        {
          id: order.id,
          type: 'order',
          attributes: {
            products: [
              {
                name: 'The Strangler',
                price: '299.99',
              },
            ],
          },
          relationships: {},
        },
      ],
    });

    await settled();

    assert.dom('[data-product]').exists({ count: 1 });
    assert.dom('[data-product="0"]').hasText('The Strangler: 299.99');
  });

  test('fragment is destroyed', async function (this: TestContext, assert: Assert) {
    const order = store.createRecord('order', { id: 1 });

    store.push({
      data: [
        {
          id: order.id,
          type: 'order',
          attributes: {
            product: {
              name: 'The Strangler',
              price: '299.99',
            },
          },
          relationships: {},
        },
      ],
    });

    await render(
      <template>
        {{#let order.product as |product|}}
          <span data-product>{{product.name}}: {{product.price}}</span>
        {{/let}}
      </template>,
    );

    assert.dom('[data-product]').hasText('The Strangler: 299.99');

    server.delete('/orders/1', () => [204]);
    await order.destroyRecord();

    assert.dom('[data-product]').hasText('The Strangler: 299.99');
  });

  test('fragment array is destroyed', async function (this: TestContext, assert: Assert) {
    const order = store.createRecord('order', { id: 1 });

    store.push({
      data: [
        {
          id: order.id,
          type: 'order',
          attributes: {
            products: [
              {
                name: 'The Strangler',
                price: '299.99',
              },
              {
                name: 'Tears of Lys',
                price: '499.99',
              },
            ],
          },
          relationships: {},
        },
      ],
    });

    await render(
      <template>
        <ul>
          {{#each order.products as |product idx|}}
            <li data-product="{{idx}}">{{product.name}}: {{product.price}}</li>
          {{/each}}
        </ul>
      </template>,
    );

    assert.dom('[data-product]').exists({ count: 2 });
    assert.dom('[data-product="0"]').hasText('The Strangler: 299.99');
    assert.dom('[data-product="1"]').hasText('Tears of Lys: 499.99');

    server.delete('/orders/1', () => [204]);
    await order.destroyRecord();

    assert.dom('[data-product]').exists({ count: 2 });
    assert.dom('[data-product="0"]').hasText('The Strangler: 299.99');
    assert.dom('[data-product="1"]').hasText('Tears of Lys: 499.99');
  });

  test('array destroyed', async function (this: TestContext, assert: Assert) {
    const person = store.createRecord('person', { id: 1 });

    store.push({
      data: [
        {
          id: person.id,
          type: 'person',
          attributes: {
            titles: ['Hand of the King', 'Master of Coin'],
          },
          relationships: {},
        },
      ],
    });

    await render(
      <template>
        <ul>
          {{#each person.titles as |title idx|}}
            <li data-title="{{idx}}">{{title}}</li>
          {{/each}}
        </ul>
      </template>,
    );

    assert.dom('[data-title]').exists({ count: 2 });
    assert.dom('[data-title="0"]').hasText('Hand of the King');
    assert.dom('[data-title="1"]').hasText('Master of Coin');

    server.delete('/people/1', () => [204]);
    await person.destroyRecord();

    assert.dom('[data-title]').exists({ count: 2 });
    assert.dom('[data-title="0"]').hasText('Hand of the King');
    assert.dom('[data-title="1"]').hasText('Master of Coin');
  });
});
