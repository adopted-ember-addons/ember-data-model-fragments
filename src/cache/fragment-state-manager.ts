import { assert } from '@ember/debug';
import { typeOf } from '@ember/utils';
import { isArray } from '@ember/array';
import { recordIdentifierFor } from '@ember-data/store';
import { dependencySatisfies, macroCondition } from '@embroider/macros';
import { getActualFragmentType, isFragment } from '../fragment.ts';
import isInstanceOfType from '../util/instance-of-type.ts';
import fragmentCacheFor from '../util/fragment-cache.ts';
import {
  normalizeFragmentData,
  unnormalizedData,
} from '../util/fragment-data.ts';
import type {
  FragmentIdentifier,
  FragmentOwnerInfo,
} from '../-private/types.ts';

/**
 * Simple array diff implementation.
 * Returns an object with `firstChangeIndex` indicating where the arrays first differ.
 * Returns `{ firstChangeIndex: null }` if arrays are identical.
 *
 * @param {Array} oldArray
 * @param {Array} newArray
 * @returns {Object} Object with firstChangeIndex property
 */
function diffArray(
  oldArray: any,
  newArray: any,
): { firstChangeIndex: number | null } {
  if (oldArray === newArray) {
    return { firstChangeIndex: null };
  }

  if (!oldArray || !newArray) {
    return { firstChangeIndex: 0 };
  }

  if (oldArray.length !== newArray.length) {
    return { firstChangeIndex: Math.min(oldArray.length, newArray.length) };
  }

  for (let i = 0; i < oldArray.length; i++) {
    if (oldArray[i] !== newArray[i]) {
      return { firstChangeIndex: i };
    }
  }

  return { firstChangeIndex: null };
}

/**
 * Behavior for single fragment attributes
 */
class FragmentBehavior {
  declare stateManager: FragmentStateManager;
  declare identifier: FragmentIdentifier;
  declare definition: any;

  constructor(
    stateManager: FragmentStateManager,
    identifier: FragmentIdentifier,
    definition: any,
  ) {
    this.stateManager = stateManager;
    this.identifier = identifier;
    this.definition = definition;
  }

  getDefaultValue(key: string): any {
    const { options } = this.definition;
    if (options.defaultValue === undefined) {
      return null;
    }
    let defaultValue: any;
    if (typeof options.defaultValue === 'function') {
      const record = this.stateManager._getRecord(this.identifier);
      defaultValue = options.defaultValue.call(null, record, options, key);
    } else {
      defaultValue = options.defaultValue;
    }
    assert(
      "The fragment's default value must be an object or null",
      defaultValue === null ||
        typeOf(defaultValue) === 'object' ||
        isFragment(defaultValue),
    );
    if (defaultValue === null) {
      return null;
    }
    if (isFragment(defaultValue)) {
      assert(
        `The fragment's default value must be a '${this.definition.modelName}' fragment`,
        isInstanceOfType(
          this.stateManager.__storeWrapper._store.modelFor(
            this.definition.modelName,
          ),
          defaultValue,
        ),
      );
      const fragmentIdentifier = this.stateManager._identifierFor(defaultValue);
      this.stateManager.setFragmentOwner(
        fragmentIdentifier,
        this.identifier,
        key,
      );
      return fragmentIdentifier;
    }
    return this.stateManager._newFragmentIdentifier(
      this.identifier,
      this.definition,
      defaultValue,
    );
  }

  pushData(fragment: any, canonical: any): any {
    assert(
      'Fragment canonical value must be an object or null',
      canonical === null || typeOf(canonical) === 'object',
    );

    if (canonical === null) {
      return null;
    }

    if (fragment) {
      this.stateManager._fragmentPushData(fragment, { attributes: canonical });
      return fragment;
    }
    return this.stateManager._newFragmentIdentifier(
      this.identifier,
      this.definition,
      canonical,
    );
  }

  willCommit(fragment: any): void {
    this.stateManager._fragmentWillCommit(fragment);
  }

  didCommit(fragment: any, canonical: any): any {
    assert(
      'Fragment canonical value must be an object',
      canonical == null || typeOf(canonical) === 'object',
    );

    if (canonical == null) {
      if (fragment) {
        this.stateManager._fragmentDidCommit(fragment, null);
      }

      if (canonical === null) {
        return null;
      }

      return fragment;
    }

    if (fragment) {
      this.stateManager._fragmentDidCommit(fragment, { attributes: canonical });
      return fragment;
    }

    return this.stateManager._newFragmentIdentifier(
      this.identifier,
      this.definition,
      canonical,
    );
  }

  commitWasRejected(fragment: any): void {
    this.stateManager._fragmentCommitWasRejected(fragment);
  }

  rollback(fragment: any): void {
    this.stateManager._fragmentRollbackAttributes(fragment);
  }

  unload(fragment: any): void {
    this.stateManager._fragmentUnloadRecord(fragment);
  }

  isDirty(value: any, originalValue: any): boolean {
    return (
      value !== originalValue ||
      (value !== null && this.stateManager.hasChangedAttributes(value))
    );
  }

  currentState(fragment: any): any {
    return fragment === null
      ? null
      : this.stateManager.getCurrentState(fragment);
  }

  canonicalState(fragment: any): any {
    return fragment === null
      ? null
      : this.stateManager.getCanonicalState(fragment);
  }
}

/**
 * Behavior for fragment array attributes
 */
class FragmentArrayBehavior {
  declare stateManager: FragmentStateManager;
  declare identifier: FragmentIdentifier;
  declare definition: any;

  constructor(
    stateManager: FragmentStateManager,
    identifier: FragmentIdentifier,
    definition: any,
  ) {
    this.stateManager = stateManager;
    this.identifier = identifier;
    this.definition = definition;
  }

  getDefaultValue(key: string): any {
    const { options } = this.definition;
    if (options.defaultValue === undefined) {
      return [];
    }
    let defaultValue: any;
    if (typeof options.defaultValue === 'function') {
      const record = this.stateManager._getRecord(this.identifier);
      defaultValue = options.defaultValue.call(null, record, options, key);
    } else {
      defaultValue = options.defaultValue;
    }
    assert(
      "The fragment array's default value must be an array of fragments or null",
      defaultValue === null ||
        (isArray(defaultValue) &&
          (defaultValue as any[]).every(
            (v: any) => typeOf(v) === 'object' || isFragment(v),
          )),
    );
    if (defaultValue === null) {
      return null;
    }
    return defaultValue.map((item: any) => {
      if (isFragment(item)) {
        assert(
          `The fragment array's default value can only include '${this.definition.modelName}' fragments`,
          isInstanceOfType(
            this.stateManager.__storeWrapper._store.modelFor(
              this.definition.modelName,
            ),
            item,
          ),
        );
        const fragmentIdentifier = this.stateManager._identifierFor(item);
        this.stateManager.setFragmentOwner(
          fragmentIdentifier,
          this.identifier,
          key,
        );
        return fragmentIdentifier;
      }
      return this.stateManager._newFragmentIdentifier(
        this.identifier,
        this.definition,
        item,
      );
    });
  }

  pushData(fragmentArray: any, canonical: any): any {
    assert(
      'Fragment array canonical value must be an array of objects',
      canonical === null ||
        (isArray(canonical) &&
          (canonical as any[]).every((v: any) => typeOf(v) === 'object')),
    );

    if (canonical === null) {
      return null;
    }

    return canonical.map((attributes: any, i: number) => {
      const fragment = fragmentArray?.[i];
      if (fragment) {
        this.stateManager._fragmentPushData(fragment, { attributes });
        return fragment;
      } else {
        return this.stateManager._newFragmentIdentifier(
          this.identifier,
          this.definition,
          attributes,
        );
      }
    });
  }

  willCommit(fragmentArray: any): void {
    fragmentArray.forEach((fragment: any) =>
      this.stateManager._fragmentWillCommit(fragment),
    );
  }

  didCommit(fragmentArray: any, canonical: any): any {
    assert(
      'Fragment array canonical value must be an array of objects',
      canonical == null ||
        (isArray(canonical) &&
          (canonical as any[]).every((v: any) => typeOf(v) === 'object')),
    );

    if (canonical == null) {
      fragmentArray?.forEach((fragment: any) =>
        this.stateManager._fragmentDidCommit(fragment, null),
      );
      if (canonical === null) {
        return null;
      }
      return fragmentArray;
    }

    const result = canonical.map((attributes: any, i: number) => {
      const fragment = fragmentArray?.[i];
      if (fragment) {
        this.stateManager._fragmentDidCommit(fragment, { attributes });
        return fragment;
      } else {
        return this.stateManager._newFragmentIdentifier(
          this.identifier,
          this.definition,
          attributes,
        );
      }
    });

    for (let i = canonical.length; i < fragmentArray?.length; ++i) {
      this.stateManager._fragmentDidCommit(fragmentArray[i], null);
    }
    return result;
  }

  commitWasRejected(fragmentArray: any): void {
    fragmentArray.forEach((fragment: any) =>
      this.stateManager._fragmentCommitWasRejected(fragment),
    );
  }

  rollback(fragmentArray: any): void {
    fragmentArray.forEach((fragment: any) =>
      this.stateManager._fragmentRollbackAttributes(fragment),
    );
  }

  unload(fragmentArray: any): void {
    fragmentArray.forEach((fragment: any) =>
      this.stateManager._fragmentUnloadRecord(fragment),
    );
  }

  isDirty(value: any, originalValue: any): boolean {
    return (
      !isArrayEqual(value, originalValue) ||
      (value !== null &&
        value.some((id: any) => this.stateManager.hasChangedAttributes(id)))
    );
  }

  currentState(fragmentArray: any): any {
    return fragmentArray === null
      ? null
      : fragmentArray.map((fragment: any) =>
          this.stateManager.getCurrentState(fragment),
        );
  }

  canonicalState(fragmentArray: any): any {
    return fragmentArray === null
      ? null
      : fragmentArray.map((fragment: any) =>
          this.stateManager.getCanonicalState(fragment),
        );
  }
}

/**
 * Behavior for plain array attributes
 */
class ArrayBehavior {
  declare stateManager: FragmentStateManager;
  declare identifier: FragmentIdentifier;
  declare definition: any;

  constructor(
    stateManager: FragmentStateManager,
    identifier: FragmentIdentifier,
    definition: any,
  ) {
    this.stateManager = stateManager;
    this.identifier = identifier;
    this.definition = definition;
  }

  getDefaultValue(key: string): any {
    const { options } = this.definition;
    if (options.defaultValue === undefined) {
      return [];
    }
    let defaultValue: any;
    if (typeof options.defaultValue === 'function') {
      const record = this.stateManager._getRecord(this.identifier);
      defaultValue = options.defaultValue.call(null, record, options, key);
    } else {
      defaultValue = options.defaultValue;
    }
    assert(
      "The array's default value must be an array or null",
      defaultValue === null || isArray(defaultValue),
    );
    if (defaultValue === null) {
      return null;
    }
    return defaultValue.slice();
  }

  pushData(array: any, canonical: any): any {
    assert('Array value must be an array', array === null || isArray(array));
    assert(
      'Array canonical value must be an array',
      canonical === null || isArray(canonical),
    );
    if (canonical === null) {
      return null;
    }
    return canonical.slice();
  }

  willCommit(): void {
    // nothing to do
  }

  didCommit(array: any, canonical: any): any {
    assert('Array value must be an array', array === null || isArray(array));
    assert(
      'Array canonical value must be an array',
      canonical === null || canonical === undefined || isArray(canonical),
    );
    if (canonical === null) {
      return null;
    }
    if (canonical === undefined) {
      return array;
    }
    return canonical.slice();
  }

  commitWasRejected(): void {
    // nothing to do
  }

  rollback(): void {
    // nothing to do
  }

  unload(): void {
    // nothing to do
  }

  isDirty(value: any, originalValue: any): boolean {
    return !isArrayEqual(value, originalValue);
  }

  currentState(array: any): any {
    return array === null ? null : array.slice();
  }

  canonicalState(array: any): any {
    return array === null ? null : array.slice();
  }
}

type Behavior = FragmentBehavior | FragmentArrayBehavior | ArrayBehavior;

/**
 * FragmentStateManager manages fragment-specific state keyed by identifier.
 * It replaces the per-resource FragmentRecordData with a centralized state store.
 */
export default class FragmentStateManager {
  declare __storeWrapper: any;
  declare __fragmentData: Map<string, Record<string, any>>;
  declare __fragments: Map<string, Record<string, any> | null>;
  declare __inFlightFragments: Map<string, Record<string, any> | null>;
  declare __fragmentOwners: Map<string, FragmentOwnerInfo>;
  declare __fragmentArrayCache: Map<string, Record<string, any>>;
  declare __behaviors: Map<string, Record<string, Behavior>>;
  declare __committedFragments: Set<string>;
  declare __inFlightAttrValues: Map<string, Record<string, any>>;

  constructor(storeWrapper: any) {
    this.__storeWrapper = storeWrapper;
    // Keyed by identifier.lid
    this.__fragmentData = new Map(); // canonical server state
    this.__fragments = new Map(); // dirty local state
    this.__inFlightFragments = new Map(); // in-flight state
    this.__fragmentOwners = new Map(); // fragment → {ownerIdentifier, key}
    this.__fragmentArrayCache = new Map(); // cached StatefulArray/FragmentArray instances
    this.__behaviors = new Map(); // identifier.lid → {key → Behavior}
    this.__committedFragments = new Set(); // fragments that have been committed (no longer new)
    this.__inFlightAttrValues = new Map(); // in-flight non-fragment attribute values (for commit)
  }

  get store(): any {
    return this.__storeWrapper._store;
  }

  get cache(): any {
    return fragmentCacheFor(this.store);
  }

  get innerCache(): any {
    return this.cache.__innerCache;
  }

  _identifierFor(fragmentOrRecord: any): FragmentIdentifier {
    // Use recordIdentifierFor for records/fragments that already exist
    // This is the correct way to get an identifier from an instantiated record
    return recordIdentifierFor(fragmentOrRecord) as FragmentIdentifier;
  }

  _getRecord(identifier: FragmentIdentifier, properties?: any): any {
    return this.store._instanceCache.getRecord(identifier, properties);
  }

  _peekRecord(identifier: FragmentIdentifier): any {
    if (macroCondition(dependencySatisfies('ember-data', '>=4.13.0-alpha.0'))) {
      return this.store._instanceCache.peek(identifier);
    }

    return this.store._instanceCache.peek({ identifier, bucket: 'record' });
  }

  _getBehaviors(identifier: FragmentIdentifier): Record<string, Behavior> {
    let behaviors = this.__behaviors.get(identifier.lid);
    if (behaviors) {
      return behaviors;
    }

    behaviors = Object.create(null) as Record<string, Behavior>;

    const definitions = this.__storeWrapper
      .getSchemaDefinitionService()
      .attributesDefinitionFor(identifier);

    for (const [key, definition] of Object.entries<any>(definitions)) {
      // Support both metadata formats:
      // - ember-data 4.12: definition.isFragment (direct property on meta)
      // - ember-data 4.13: definition.options.isFragment (transformed by FragmentSchemaService)
      const isFragmentAttr =
        definition.isFragment || definition.options?.isFragment;

      if (!isFragmentAttr) {
        continue;
      }

      // Get the fragment kind from the appropriate location:
      // - ember-data 4.12: definition.kind (original location)
      // - ember-data 4.13: definition.options.fragmentKind (preserved by FragmentSchemaService)
      const fragmentKind = definition.options?.fragmentKind || definition.kind;

      switch (fragmentKind) {
        case 'fragment-array':
          behaviors[key] = new FragmentArrayBehavior(
            this,
            identifier,
            definition,
          );
          break;
        case 'fragment':
          behaviors[key] = new FragmentBehavior(this, identifier, definition);
          break;
        case 'array':
          behaviors[key] = new ArrayBehavior(this, identifier, definition);
          break;
        default:
          assert(`Unsupported fragment type: ${fragmentKind}`);
          break;
      }
    }

    this.__behaviors.set(identifier.lid, behaviors);
    return behaviors;
  }

  _getFragmentDataMap(identifier: FragmentIdentifier): Record<string, any> {
    let data = this.__fragmentData.get(identifier.lid);
    if (!data) {
      data = Object.create(null) as Record<string, any>;
      this.__fragmentData.set(identifier.lid, data);
    }
    return data;
  }

  _getFragmentsMap(identifier: FragmentIdentifier): Record<string, any> {
    let data = this.__fragments.get(identifier.lid);
    if (!data) {
      data = Object.create(null) as Record<string, any>;
      this.__fragments.set(identifier.lid, data);
    }
    return data;
  }

  _getInFlightFragmentsMap(
    identifier: FragmentIdentifier,
  ): Record<string, any> {
    let data = this.__inFlightFragments.get(identifier.lid);
    if (!data) {
      data = Object.create(null) as Record<string, any>;
      this.__inFlightFragments.set(identifier.lid, data);
    }
    return data;
  }

  _getFragmentArrayCacheMap(
    identifier: FragmentIdentifier,
  ): Record<string, any> {
    let cache = this.__fragmentArrayCache.get(identifier.lid);
    if (!cache) {
      cache = Object.create(null) as Record<string, any>;
      this.__fragmentArrayCache.set(identifier.lid, cache);
    }
    return cache;
  }

  _getFragmentDefault(identifier: FragmentIdentifier, key: string): any {
    const fragmentData = this._getFragmentDataMap(identifier);

    // Guard against re-entrant calls during fragment creation.
    // When creating a fragment identifier, ember-data may trigger notifications
    // that cause getAttr to be called again before we've finished initializing.
    // By checking if the key exists (even as undefined), we prevent infinite recursion.
    if (key in fragmentData) {
      return fragmentData[key];
    }

    const behaviors = this._getBehaviors(identifier);
    const behavior = behaviors[key];
    assert(
      `Attribute '${key}' for model '${identifier.type}' must be a fragment`,
      behavior != null,
    );

    // Set sentinel value BEFORE creating the fragment to prevent re-entrancy.
    // This ensures any re-entrant calls to getFragment will find this key
    // and return early instead of trying to create another default.
    fragmentData[key] = undefined;

    const defaultValue = behavior.getDefaultValue(key);
    fragmentData[key] = defaultValue;
    return defaultValue;
  }

  getFragment(identifier: FragmentIdentifier, key: string): any {
    const fragments = this.__fragments.get(identifier.lid);
    if (fragments && key in fragments) {
      return fragments[key];
    }
    const inFlight = this.__inFlightFragments.get(identifier.lid);
    if (inFlight && key in inFlight) {
      return inFlight[key];
    }
    const fragmentData = this.__fragmentData.get(identifier.lid);
    if (fragmentData && key in fragmentData) {
      return fragmentData[key];
    }
    return this._getFragmentDefault(identifier, key);
  }

  hasFragment(identifier: FragmentIdentifier, key: string) {
    const fragments = this.__fragments.get(identifier.lid);
    if (fragments && key in fragments) {
      return true;
    }
    const inFlight = this.__inFlightFragments.get(identifier.lid);
    if (inFlight && key in inFlight) {
      return true;
    }
    const fragmentData = this.__fragmentData.get(identifier.lid);
    return fragmentData && key in fragmentData;
  }

  setDirtyFragment(
    identifier: FragmentIdentifier,
    key: string,
    value: any,
  ): void {
    const behaviors = this._getBehaviors(identifier);
    const behavior = behaviors[key];
    assert(
      `Attribute '${key}' for model '${identifier.type}' must be a fragment`,
      behavior != null,
    );
    const inFlight = this.__inFlightFragments.get(identifier.lid);
    const fragmentData = this.__fragmentData.get(identifier.lid);
    let originalValue;
    if (inFlight && key in inFlight) {
      originalValue = inFlight[key];
    } else if (fragmentData && key in fragmentData) {
      originalValue = fragmentData[key];
    } else {
      originalValue = this._getFragmentDefault(identifier, key);
    }
    const isDirty = behavior.isDirty(value, originalValue);
    const oldDirty = this.isFragmentDirty(identifier, key);
    if (isDirty !== oldDirty) {
      this._notifyStateChange(identifier, key);
    }
    const fragments = this._getFragmentsMap(identifier);
    if (isDirty) {
      fragments[key] = value;
      this._fragmentDidDirty(identifier);
    } else {
      delete fragments[key];
      this._fragmentDidReset(identifier);
    }
  }

  isFragmentDirty(identifier: FragmentIdentifier, key: string): boolean {
    const fragments = this.__fragments.get(identifier.lid);
    return fragments?.[key] !== undefined;
  }

  getFragmentOwner(
    identifier: FragmentIdentifier,
  ): FragmentOwnerInfo | undefined {
    return this.__fragmentOwners.get(identifier.lid);
  }

  setFragmentOwner(
    fragmentIdentifier: FragmentIdentifier,
    ownerIdentifier: FragmentIdentifier,
    key: string,
  ): void {
    assert(
      'Fragments can only belong to one owner, try copying instead',
      !this.__fragmentOwners.has(fragmentIdentifier.lid) ||
        this.__fragmentOwners.get(fragmentIdentifier.lid)!.ownerIdentifier ===
          ownerIdentifier,
    );
    this.__fragmentOwners.set(fragmentIdentifier.lid, {
      ownerIdentifier,
      key,
    });
  }

  /**
   * Returns true if the given attribute value is, or contains, an instantiated
   * Fragment. Used by FragmentCache.clientDidCreate to route fragment-instance
   * initialization (from `store.createRecord(type, { key: fragmentInstance })`)
   * through the adopt-fragment path instead of pushFragmentData (which only
   * accepts raw object/null canonical data).
   */
  valueContainsFragmentInstance(value: any): boolean {
    if (value == null) {
      return false;
    }
    if (isFragment(value)) {
      return true;
    }
    if (isArray(value)) {
      return (value as any[]).some((item: any) => isFragment(item));
    }
    return false;
  }

  /**
   * Adopt an existing fragment instance (or array of fragment instances) for the
   * given owner identifier + key. This is used by the client-created path
   * (`createRecord(...props)`) when consumers pass already-instantiated
   * fragments rather than raw object data.
   *
   * Returns the canonical fragment identifier value to be stored in the
   * fragment data map (a single identifier for `fragment` kind, an array of
   * identifiers for `fragment-array` kind).
   *
   * Asserts when the provided value does not match the fragment kind/type
   * declared on the owner's schema.
   */
  adoptFragmentForKey(
    ownerIdentifier: FragmentIdentifier,
    key: string,
    value: any,
  ): any {
    const behaviors = this._getBehaviors(ownerIdentifier);
    const behavior = behaviors[key];
    assert(
      `Attribute '${key}' for model '${ownerIdentifier.type}' must be a fragment`,
      behavior != null,
    );

    const definition = behavior.definition;
    const isArrayBehavior = behavior instanceof FragmentArrayBehavior;
    const isSingleFragmentBehavior = behavior instanceof FragmentBehavior;

    // Only single-fragment and fragment-array behaviors support adopting
    // fragment instances. Plain array behavior should never receive a
    // fragment instance.
    if (!isSingleFragmentBehavior && !isArrayBehavior) {
      return undefined;
    }

    if (isSingleFragmentBehavior) {
      if (value === null) {
        return null;
      }
      if (!isFragment(value)) {
        return undefined;
      }
      assert(
        `The value provided for fragment attribute '${key}' must be a '${definition.modelName}' fragment`,
        isInstanceOfType(
          this.__storeWrapper._store.modelFor(definition.modelName),
          value,
        ),
      );
      const fragmentIdentifier = this._identifierFor(value);
      this.setFragmentOwner(fragmentIdentifier, ownerIdentifier, key);
      return fragmentIdentifier;
    }

    // fragment-array behavior
    if (value === null) {
      return null;
    }
    if (!isArray(value)) {
      return undefined;
    }
    // Only treat the value as fragment-instance input if at least one entry is
    // a fragment instance. Otherwise let the regular pushData path handle it
    // (raw object array).
    if (!(value as any[]).some((item: any) => isFragment(item))) {
      return undefined;
    }
    return (value as any[]).map((item: any) => {
      if (isFragment(item)) {
        assert(
          `The value provided for fragment array attribute '${key}' can only include '${definition.modelName}' fragments`,
          isInstanceOfType(
            this.__storeWrapper._store.modelFor(definition.modelName),
            item,
          ),
        );
        const fragmentIdentifier = this._identifierFor(item);
        this.setFragmentOwner(fragmentIdentifier, ownerIdentifier, key);
        return fragmentIdentifier;
      }
      // Raw object entry mixed in with fragments - create a new fragment for it.
      return this._newFragmentIdentifier(ownerIdentifier, definition, item);
    });
  }

  /**
   * Set canonical fragment data for a key on an owner identifier. Used by the
   * client-created path after adopting fragment instances so subsequent
   * getFragment/getCurrentState calls find the canonical value without going
   * through pushData (which only accepts raw object/null canonical data).
   */
  setCanonicalFragmentValue(
    identifier: FragmentIdentifier,
    key: string,
    value: any,
  ): void {
    const fragmentData = this._getFragmentDataMap(identifier);
    fragmentData[key] = value;
  }

  _newFragmentIdentifierForKey(
    identifier: FragmentIdentifier,
    key: string,
    attributes: any,
  ): FragmentIdentifier {
    const behaviors = this._getBehaviors(identifier);
    const behavior = behaviors[key];
    assert(
      `Attribute '${key}' for model '${identifier.type}' must be a fragment`,
      behavior != null,
    );
    return this._newFragmentIdentifier(
      identifier,
      behavior.definition,
      attributes,
    );
  }

  _newFragmentIdentifier(
    ownerIdentifier: FragmentIdentifier,
    definition: any,
    attributes: any,
  ): FragmentIdentifier {
    // Payload data the serializer left for us: resolve the type from it,
    // then normalize it with that type's serializer
    const payloadData = unnormalizedData(attributes);
    const type = getActualFragmentType(
      definition.modelName,
      definition.options,
      payloadData ?? attributes,
      this._getRecord(ownerIdentifier),
    );

    if (payloadData) {
      attributes = normalizeFragmentData(this.store, type, payloadData);
    }

    const fragmentIdentifier =
      this.store.identifierCache.createIdentifierForNewRecord({ type });
    this.setFragmentOwner(fragmentIdentifier, ownerIdentifier, definition.name);
    this.innerCache.clientDidCreate(fragmentIdentifier, {});

    if (attributes) {
      this.innerCache.upsert(fragmentIdentifier, { attributes }, false);
    }

    // Process any nested fragment attributes. Like clientDidCreate, skip the
    // notifications: this is the new fragment's initial state, but its record
    // may already exist (the nested `_newFragmentIdentifier` calls create it
    // via `_getRecord`). From ember-data 5.8, Model#notifyPropertyChange
    // consumes the property before dirtying it, so notifying during render
    // throws a mutation-after-consumption error
    this.pushFragmentData(fragmentIdentifier, { attributes }, false, false);
    return fragmentIdentifier;
  }

  hasChangedAttributes(identifier: FragmentIdentifier): boolean {
    return (
      this.hasChangedFragments(identifier) ||
      this.innerCache.hasChangedAttrs(identifier)
    );
  }

  hasChangedFragments(identifier: FragmentIdentifier): boolean {
    const fragments = this.__fragments.get(identifier.lid);
    const inFlight = this.__inFlightFragments.get(identifier.lid);
    // Explicitly return boolean to ensure false instead of undefined
    return Boolean(
      (fragments && Object.keys(fragments).length > 0) ||
      (inFlight && Object.keys(inFlight).length > 0),
    );
  }

  getCanonicalState(identifier: FragmentIdentifier): Record<string, any> {
    const result: Record<string, any> = {};
    const definitions = this.__storeWrapper
      .getSchemaDefinitionService()
      .attributesDefinitionFor(identifier);
    const cache = this.innerCache;

    // Get changed attrs from inner cache to find original values for dirty attrs
    const changedAttrs = cache.changedAttrs(identifier);

    // Get canonical values for all attributes
    for (const [key, definition] of Object.entries<any>(definitions)) {
      const isFragmentAttr =
        definition.isFragment || definition.options?.isFragment;
      if (isFragmentAttr) {
        // Fragment attributes - use behavior's canonicalState
        const behaviors = this._getBehaviors(identifier);
        const behavior = behaviors[key];
        const fragmentData = this._getFragmentDataMap(identifier);
        const value =
          key in fragmentData
            ? fragmentData[key]
            : this._getFragmentDefault(identifier, key);
        result[key] = behavior!.canonicalState(value);
      } else {
        // Regular attributes - get canonical (original) value
        // If attr is dirty, changedAttrs has [oldValue, newValue], use oldValue
        // Otherwise, current value = canonical value
        if (key in changedAttrs) {
          result[key] = changedAttrs[key][0]; // old (canonical) value
        } else {
          result[key] = cache.getAttr(identifier, key);
        }
      }
    }
    return result;
  }

  getCurrentState(identifier: FragmentIdentifier): Record<string, any> {
    const result: Record<string, any> = {};
    const definitions = this.__storeWrapper
      .getSchemaDefinitionService()
      .attributesDefinitionFor(identifier);

    // Get current values for all attributes
    for (const [key, definition] of Object.entries<any>(definitions)) {
      const isFragmentAttr =
        definition.isFragment || definition.options?.isFragment;
      if (isFragmentAttr) {
        // Fragment attributes - use behavior's currentState
        const behaviors = this._getBehaviors(identifier);
        const behavior = behaviors[key];
        result[key] = behavior!.currentState(this.getFragment(identifier, key));
      } else {
        // Regular attributes - get from inner cache
        const cache = this.innerCache;
        result[key] = cache.getAttr(identifier, key);
      }
    }
    return result;
  }

  changedFragments(identifier: FragmentIdentifier): Record<string, any> {
    const diffData = Object.create(null) as Record<string, any>;
    const behaviors = this._getBehaviors(identifier);
    const fragments = this.__fragments.get(identifier.lid) || {};
    const inFlight = this.__inFlightFragments.get(identifier.lid) || {};
    const fragmentsOrInFlight =
      Object.keys(inFlight).length > 0 ? inFlight : fragments;
    const fragmentData = this._getFragmentDataMap(identifier);

    // Check keys that are in the dirty fragments map
    for (const [key, newFragment] of Object.entries(fragmentsOrInFlight)) {
      const behavior = behaviors[key];
      const oldFragment = fragmentData[key];
      diffData[key] = [
        behavior!.canonicalState(oldFragment),
        behavior!.currentState(newFragment),
      ];
    }

    // Also check canonical fragments that may have internal dirty state
    // (e.g., when fragment.someAttr = newValue changes the fragment's internal state)
    for (const [key, behavior] of Object.entries(behaviors)) {
      if (key in diffData) {
        continue; // Already handled above
      }
      const canonicalValue = fragmentData[key];
      if (canonicalValue && behavior.isDirty(canonicalValue, canonicalValue)) {
        // Fragment has internal dirty state but wasn't replaced
        diffData[key] = [
          behavior.canonicalState(canonicalValue),
          behavior.currentState(canonicalValue),
        ];
      }
    }

    return diffData;
  }

  _changedFragmentKeys(
    identifier: FragmentIdentifier,
    updates: Record<string, any>,
  ): string[] {
    const changedKeys: string[] = [];
    const fragmentData = this._getFragmentDataMap(identifier);
    const inFlight = this.__inFlightFragments.get(identifier.lid) || {};
    const fragments = this.__fragments.get(identifier.lid) || {};
    const original = Object.assign({}, fragmentData, inFlight);
    for (const key of Object.keys(updates)) {
      if (fragments[key]) {
        continue;
      }
      const eitherIsNull = original[key] === null || updates[key] === null;
      if (
        eitherIsNull ||
        diffArray(original[key], updates[key]).firstChangeIndex !== null
      ) {
        changedKeys.push(key);
      }
    }
    return changedKeys;
  }

  pushFragmentData(
    identifier: FragmentIdentifier,
    data: any,
    calculateChange: boolean,
    shouldNotify = true,
  ): string[] {
    let changedFragmentKeys: string[] | undefined;
    const behaviors = this._getBehaviors(identifier);
    const subFragmentsToProcess: {
      key: string;
      behavior: Behavior;
      canonical: any;
    }[] = [];

    if (data.attributes) {
      for (const [key, behavior] of Object.entries(behaviors)) {
        const canonical = data.attributes[key];
        if (canonical === undefined) {
          continue;
        }
        subFragmentsToProcess.push({ key, behavior, canonical });
      }
    }

    if (subFragmentsToProcess.length > 0) {
      const newCanonicalFragments: Record<string, any> = {};
      const fragmentData = this._getFragmentDataMap(identifier);

      subFragmentsToProcess.forEach(({ key, behavior, canonical }) => {
        const current =
          key in fragmentData
            ? fragmentData[key]
            : this._getFragmentDefault(identifier, key);
        newCanonicalFragments[key] = behavior.pushData(current, canonical);
      });

      // Always calculate which keys changed so we can notify observers
      changedFragmentKeys = this._changedFragmentKeys(
        identifier,
        newCanonicalFragments,
      );

      Object.assign(fragmentData, newCanonicalFragments);

      if (shouldNotify) {
        // Notify the storeWrapper that fragment attributes changed when this is
        // an update to existing state. For clientDidCreate initialization we
        // skip notification so initial props don't look like post-consumption
        // mutations during first render in WarpDrive 5.8.
        changedFragmentKeys.forEach((key) => {
          this.__storeWrapper.notifyChange(identifier, 'attributes', key);
          const arrayCache = this.__fragmentArrayCache.get(identifier.lid);
          arrayCache?.[key]?.notify();
        });
      }
    }

    return calculateChange ? changedFragmentKeys || [] : [];
  }

  willCommitFragments(identifier: FragmentIdentifier): void {
    const behaviors = this._getBehaviors(identifier);
    for (const [key, behavior] of Object.entries(behaviors)) {
      const data = this.getFragment(identifier, key);
      if (data) {
        behavior.willCommit(data);
      }
    }
    const fragments = this.__fragments.get(identifier.lid);
    this.__inFlightFragments.set(
      identifier.lid,
      fragments || Object.create(null),
    );
    this.__fragments.set(identifier.lid, null);
  }

  _updateChangedFragments(identifier: FragmentIdentifier): void {
    const fragments = this.__fragments.get(identifier.lid);
    if (!fragments) return;
    const fragmentData = this._getFragmentDataMap(identifier);
    const behaviors = this._getBehaviors(identifier);
    for (const key of Object.keys(fragments)) {
      const value = fragments[key];
      const originalValue = fragmentData[key];
      const behavior = behaviors[key];
      const isDirty = behavior!.isDirty(value, originalValue);
      if (!isDirty) {
        delete fragments[key];
      }
    }
  }

  didCommitFragments(identifier: FragmentIdentifier, data: any): string[] {
    const behaviors = this._getBehaviors(identifier);
    const newCanonicalFragments: Record<string, any> = {};
    const inFlight = this.__inFlightFragments.get(identifier.lid) || {};
    const fragmentData = this._getFragmentDataMap(identifier);

    for (const [key, behavior] of Object.entries(behaviors)) {
      let canonical;
      if (data?.attributes) {
        canonical = data.attributes[key];
      }
      const fragment = key in inFlight ? inFlight[key] : fragmentData[key];
      newCanonicalFragments[key] = behavior.didCommit(fragment, canonical);
    }

    const changedFragmentKeys = this._changedFragmentKeys(
      identifier,
      newCanonicalFragments,
    );
    Object.assign(fragmentData, newCanonicalFragments);
    this.__inFlightFragments.set(identifier.lid, null);

    this._updateChangedFragments(identifier);

    changedFragmentKeys.forEach((key) => {
      const arrayCache = this.__fragmentArrayCache.get(identifier.lid);
      arrayCache?.[key]?.notify();
    });

    return changedFragmentKeys;
  }

  commitWasRejectedFragments(identifier: FragmentIdentifier): void {
    const behaviors = this._getBehaviors(identifier);
    const inFlight = this.__inFlightFragments.get(identifier.lid) || {};
    const fragmentData = this._getFragmentDataMap(identifier);

    for (const [key, behavior] of Object.entries(behaviors)) {
      const fragment = key in inFlight ? inFlight[key] : fragmentData[key];
      if (fragment == null) {
        continue;
      }
      behavior.commitWasRejected(fragment);
    }
    const fragments = this._getFragmentsMap(identifier);
    Object.assign(fragments, inFlight);
    this.__inFlightFragments.set(identifier.lid, null);
  }

  rollbackFragments(identifier: FragmentIdentifier): string[] {
    let dirtyFragmentKeys: string[] | undefined;
    const fragments = this.__fragments.get(identifier.lid);
    if (fragments && Object.keys(fragments).length > 0) {
      dirtyFragmentKeys = Object.keys(fragments);
      dirtyFragmentKeys.forEach((key) => {
        this.rollbackFragment(identifier, key);
      });
      this.__fragments.set(identifier.lid, null);
    }
    this._notifyStateChange(identifier);
    this._fragmentDidReset(identifier);
    return dirtyFragmentKeys || [];
  }

  rollbackFragment(identifier: FragmentIdentifier, key: string): void {
    const behaviors = this._getBehaviors(identifier);
    const behavior = behaviors[key];
    assert(
      `Attribute '${key}' for model '${identifier.type}' must be a fragment`,
      behavior != null,
    );
    if (!this.isFragmentDirty(identifier, key)) {
      return;
    }
    const fragments = this.__fragments.get(identifier.lid);
    if (fragments) {
      delete fragments[key];
    }
    const fragmentData = this._getFragmentDataMap(identifier);
    const fragment = fragmentData[key];
    if (fragment == null) {
      return;
    }
    behavior.rollback(fragment);
    const arrayCache = this.__fragmentArrayCache.get(identifier.lid);
    arrayCache?.[key]?.notify();

    if (!this.hasChangedAttributes(identifier)) {
      this._notifyStateChange(identifier, key);
      this._fragmentDidReset(identifier);
    }
  }

  unloadFragments(identifier: FragmentIdentifier): void {
    // Guard against store being destroyed during teardown
    if (this.store.isDestroying || this.store.isDestroyed) {
      // Just clear our internal data structures
      this.__fragments.delete(identifier.lid);
      this.__inFlightFragments.delete(identifier.lid);
      this.__fragmentData.delete(identifier.lid);
      this.__fragmentArrayCache.delete(identifier.lid);
      return;
    }

    const behaviors = this._getBehaviors(identifier);
    const fragments = this.__fragments.get(identifier.lid) || {};
    const inFlight = this.__inFlightFragments.get(identifier.lid) || {};
    const fragmentData = this._getFragmentDataMap(identifier);

    for (const [key, behavior] of Object.entries(behaviors)) {
      // Unload the dirty value if it's a fragment (not null)
      const fragment = fragments[key];
      if (fragment != null) {
        behavior.unload(fragment);
      }

      // Unload in-flight fragments
      const inFlightFragment = inFlight[key];
      if (inFlightFragment != null) {
        behavior.unload(inFlightFragment);
      }

      // Unload the canonical data
      const data = fragmentData[key];
      if (data != null) {
        behavior.unload(data);
      }

      // Destroy fragment array cache
      const arrayCache = this.__fragmentArrayCache.get(identifier.lid);
      arrayCache?.[key]?.destroy();
    }

    // Clean up state maps
    this.__fragmentData.delete(identifier.lid);
    this.__fragments.delete(identifier.lid);
    this.__inFlightFragments.delete(identifier.lid);
    this.__fragmentArrayCache.delete(identifier.lid);
    this.__behaviors.delete(identifier.lid);
    this.__fragmentOwners.delete(identifier.lid);
  }

  _fragmentDidDirty(identifier: FragmentIdentifier): void {
    assert('Fragment is not dirty', this.hasChangedAttributes(identifier));
    const owner = this.__fragmentOwners.get(identifier.lid);
    if (!owner) {
      return;
    }
    const { ownerIdentifier, key } = owner;
    if (this.isFragmentDirty(ownerIdentifier, key)) {
      return;
    }
    const fragmentData = this._getFragmentDataMap(ownerIdentifier);
    assert(
      `Fragment '${key}' in owner '${ownerIdentifier.type}' has not been initialized`,
      key in fragmentData,
    );

    const fragments = this._getFragmentsMap(ownerIdentifier);
    fragments[key] = fragmentData[key];
    this._notifyStateChange(ownerIdentifier, key);
    this._fragmentDidDirty(ownerIdentifier);
  }

  _fragmentDidReset(identifier: FragmentIdentifier): void {
    const owner = this.__fragmentOwners.get(identifier.lid);
    if (!owner) {
      return;
    }
    const { ownerIdentifier, key } = owner;
    if (!this.isFragmentDirty(ownerIdentifier, key)) {
      return;
    }

    const behaviors = this._getBehaviors(ownerIdentifier);
    const behavior = behaviors[key];
    const value = this.getFragment(ownerIdentifier, key);
    const fragmentData = this._getFragmentDataMap(ownerIdentifier);
    const originalValue = fragmentData[key];
    const isDirty = behavior!.isDirty(value, originalValue);

    if (isDirty) {
      return;
    }

    const fragments = this.__fragments.get(ownerIdentifier.lid);
    if (fragments) {
      delete fragments[key];
    }
    this._notifyStateChange(ownerIdentifier, key);
    this._fragmentDidReset(ownerIdentifier);
  }

  _notifyStateChange(identifier: FragmentIdentifier, key?: string): void {
    this.__storeWrapper.notifyChange(identifier, 'attributes', key);
    if (macroCondition(dependencySatisfies('ember-data', '<5.8.0'))) {
      // 5.8+ already wires cache notifications into reactivity, and directly notifying
      // the record can trip mutation-after-consumption assertions during initial render.
      if (key) {
        try {
          // Only notify an existing record; getRecord would build a duplicate
          // while the fragment is still being created
          const record = this._peekRecord(identifier);
          if (record && typeof record.notifyPropertyChange === 'function') {
            record.notifyPropertyChange(key);
            // Also clear any cached value by directly removing from Ember's cache
            // This is needed because computed setters cache their return value
            // and notifyPropertyChange alone may not clear it in all Ember versions
            const meta = record.constructor.metaForProperty?.(key);
            if (meta) {
              // Force the computed property to re-evaluate by clearing its cache entry
              const cache = record['__ember_meta__']?.peekCache?.(key);
              if (cache !== undefined) {
                record['__ember_meta__']?.deleteFromCache?.(key);
              }
            }
          }
        } catch {
          // Record may not be instantiated yet
        }
      }
    }
  }

  // Normalizes payload data that the serializer left for us (see
  // `_newFragmentIdentifier`) with the existing fragment's type
  _normalizedFragmentData(identifier: FragmentIdentifier, data: any): any {
    const payloadData = unnormalizedData(data?.attributes);

    if (payloadData) {
      return {
        ...data,
        attributes: normalizeFragmentData(
          this.store,
          identifier.type,
          payloadData,
        ),
      };
    }

    return data;
  }

  // Fragment lifecycle methods using cache API directly
  _fragmentPushData(identifier: FragmentIdentifier, data: any): void {
    data = this._normalizedFragmentData(identifier, data);

    // Push data to the cache for the fragment
    if (data?.attributes) {
      const cache = this.innerCache;
      cache.upsert(identifier, data, false);
      // Notify that attributes changed so computed properties are invalidated
      for (const key of Object.keys(data.attributes)) {
        this.__storeWrapper.notifyChange(identifier, 'attributes', key);
      }
    }
    // Also process any nested fragment attributes
    this.pushFragmentData(identifier, data, false);
  }

  _fragmentWillCommit(identifier: FragmentIdentifier): void {
    // Capture the current attribute values before commit - these are what will be committed
    const innerCache = this.innerCache;
    const definitions = this.__storeWrapper
      .getSchemaDefinitionService()
      .attributesDefinitionFor(identifier);

    const inFlightValues: Record<string, any> = {};
    for (const [key, definition] of Object.entries<any>(definitions)) {
      const isFragmentAttr =
        definition.isFragment || definition.options?.isFragment;
      if (!isFragmentAttr) {
        // getAttr returns dirty value if exists, else canonical
        inFlightValues[key] = innerCache.getAttr(identifier, key);
      }
    }
    this.__inFlightAttrValues.set(identifier.lid, inFlightValues);

    // Signal to cache that fragment is being committed
    this.willCommitFragments(identifier);
    innerCache.willCommit(identifier);
  }

  _fragmentDidCommit(identifier: FragmentIdentifier, data: any): void {
    data = this._normalizedFragmentData(identifier, data);

    // Signal to cache that fragment was committed
    // Mark this fragment as committed (no longer new)
    this.__committedFragments.add(identifier.lid);

    // For fragments, we can't use __innerCache.didCommit because it requires an ID match.
    // Fragments don't have server IDs, just local IDs.
    //
    // Strategy:
    // 1. Use the in-flight values captured during willCommit as the base for canonical
    // 2. Server response values take precedence over in-flight values
    // 3. Get current values - if they differ from new canonical, preserve as dirty
    // 4. Rollback to clear in-flight state
    // 5. Upsert the committed values as new canonical
    // 6. Re-apply any new dirty changes that were made during in-flight
    const innerCache = this.innerCache;

    // Get schema for non-fragment attributes
    const definitions = this.__storeWrapper
      .getSchemaDefinitionService()
      .attributesDefinitionFor(identifier);

    // Get the in-flight values captured during willCommit
    const inFlightValues = this.__inFlightAttrValues.get(identifier.lid) || {};
    this.__inFlightAttrValues.delete(identifier.lid);

    // Get current values (may include new dirty changes made during in-flight)
    const currentValues: Record<string, any> = {};
    for (const [key, definition] of Object.entries<any>(definitions)) {
      const isFragmentAttr =
        definition.isFragment || definition.options?.isFragment;
      if (!isFragmentAttr) {
        currentValues[key] = innerCache.getAttr(identifier, key);
      }
    }

    // Server response values (if any)
    const serverAttrs = data?.attributes || {};

    // Calculate canonical values: server response > in-flight values
    const commitAttrs: Record<string, any> = {};
    const newDirtyAttrs: Record<string, any> = {};

    for (const [key, definition] of Object.entries<any>(definitions)) {
      const isFragmentAttr =
        definition.isFragment || definition.options?.isFragment;
      if (isFragmentAttr) continue;

      // Determine the new canonical value
      const canonicalValue =
        serverAttrs[key] !== undefined ? serverAttrs[key] : inFlightValues[key];

      commitAttrs[key] = canonicalValue;

      // Check if there's a new dirty change made DURING in-flight
      // Current value differs from in-flight means user made changes during save
      const currentValue = currentValues[key];
      const inFlightValue = inFlightValues[key];
      if (currentValue !== inFlightValue) {
        // User made a change during in-flight - preserve it as dirty
        // (but only if it also differs from the new canonical)
        if (currentValue !== canonicalValue) {
          newDirtyAttrs[key] = currentValue;
        }
      }
    }

    // Upsert the committed values as new canonical state BEFORE rollback.
    // This clears isNew on the inner cache, which prevents rollbackAttrs
    // from incorrectly setting isDeleted=true for newly created fragments.
    // (rollbackAttrs treats isNew records as "discard new record" and marks
    // them deleted, but here we want to transition them to saved state.)
    innerCache.upsert(identifier, { attributes: commitAttrs }, false);

    // Rollback the inner cache to clear dirty/in-flight tracking. It only
    // resets `changes` when there are local attrs, so reset them here.
    const cached = innerCache.__peek?.(identifier, false);
    if (cached) {
      cached.changes = null;
    }
    innerCache.rollbackAttrs(identifier);

    // Re-apply any new dirty changes made during in-flight
    for (const [key, value] of Object.entries(newDirtyAttrs)) {
      innerCache.setAttr(identifier, key, value);
    }

    // Notify that attributes changed so computed properties are invalidated
    const allChangedKeys = new Set([
      ...Object.keys(commitAttrs),
      ...Object.keys(newDirtyAttrs),
    ]);
    for (const key of allChangedKeys) {
      this.__storeWrapper.notifyChange(identifier, 'attributes', key);
    }

    // Process any nested fragment attributes on this fragment
    this.didCommitFragments(identifier, data);
  }

  /**
   * Check if a fragment has been committed (is no longer new)
   */
  isFragmentCommitted(identifier: FragmentIdentifier): boolean {
    return this.__committedFragments.has(identifier.lid);
  }

  _fragmentRollbackAttributes(identifier: FragmentIdentifier): void {
    // Rollback fragment attributes
    this.rollbackFragments(identifier);
    this.innerCache.rollbackAttrs(identifier);
  }

  _fragmentCommitWasRejected(identifier: FragmentIdentifier): void {
    // Signal that commit was rejected
    this.commitWasRejectedFragments(identifier);
    this.innerCache.commitWasRejected(identifier);
  }

  _fragmentUnloadRecord(identifier: FragmentIdentifier): void {
    // Unload fragment-specific state first
    this.unloadFragments(identifier);

    // Use _instanceCache.unloadRecord to properly:
    // 1. Call teardownRecord which destroys the fragment instance
    // 2. Clean up the instance cache tracking
    // 3. Unload from the cache
    // This is wrapped in try/catch because the fragment may already be unloaded/destroyed
    try {
      this.store._instanceCache.unloadRecord(identifier);
    } catch {
      // Fragment may already be unloaded or destroyed
      // Fall back to just clearing the inner cache
      try {
        this.innerCache.unloadRecord(identifier);
      } catch {
        // May already be unloaded
      }
    }
  }
}

function isArrayEqual(a: any, b: any): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; ++i) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
