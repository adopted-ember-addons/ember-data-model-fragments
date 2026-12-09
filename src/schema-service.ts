import type Store from '@ember-data/store';

function getType(resource: string | { type: string }): string {
  return typeof resource === 'string' ? resource : resource.type;
}

function isFragmentAttribute(meta: any): boolean {
  return (
    typeof meta === 'object' &&
    meta !== null &&
    'kind' in meta &&
    meta.isFragment === true &&
    (meta.kind === 'fragment' ||
      meta.kind === 'fragment-array' ||
      meta.kind === 'array')
  );
}

function transformFragmentMeta(name: string, meta: any) {
  return {
    name,
    key: name,
    kind: 'attribute',
    type: meta.type,
    options: {
      ...meta.options,
      isFragment: true,
      fragmentKind: meta.kind,
      modelName: meta.modelName,
    },
    isAttribute: true,
    isFragment: true,
    modelName: meta.modelName,
  };
}

function mergedCacheFields(fields: Map<string, any>): Map<string, any> {
  const cacheFields = new Map<string, any>();

  fields.forEach((field, key) => {
    if (field.kind === '@id' || field.kind === '@hash') {
      return;
    }

    cacheFields.set(field.sourceKey || field.name || key, field);
  });

  return cacheFields;
}

export default class FragmentSchemaService {
  declare store: Store;
  declare _schema: any;
  declare _fieldsByType: Map<string, Map<string, any>>;
  declare _cacheFieldsByType: Map<string, Map<string, any>>;
  declare _attributesByType: Map<string, Record<string, any>>;

  constructor(store: Store, schema: any) {
    this.store = store;
    this._schema = schema;
    // Merged once per type, as ember-data and EDMF look them up on every
    // attribute read, serialize and rollback, and a model's schema is fixed
    this._fieldsByType = new Map();
    this._cacheFieldsByType = new Map();
    this._attributesByType = new Map();
  }

  _fragmentDefinitionsFor(resource: any): Record<string, any> {
    const type = getType(resource);
    const modelClass: any = this.store.modelFor(type);
    const definitions: Record<string, any> = Object.create(null);

    modelClass.eachComputedProperty((name: string, meta: any) => {
      if (isFragmentAttribute(meta)) {
        definitions[name] = transformFragmentMeta(name, meta);
      }
    });

    return definitions;
  }

  _mergedFields(resource: any): Map<string, any> {
    const type = getType(resource);
    const cached = this._fieldsByType.get(type);
    if (cached) {
      return cached;
    }

    const fields = new Map<string, any>(this._schema.fields(resource));
    const fragments = this._fragmentDefinitionsFor(resource);

    Object.keys(fragments).forEach((name) => {
      fields.set(name, fragments[name]);
    });

    this._fieldsByType.set(type, fields);
    return fields;
  }

  resourceTypes(): unknown {
    return this._schema.resourceTypes();
  }

  hasResource(resource: any): boolean {
    return this._schema.hasResource(resource);
  }

  hasTrait(type: any): boolean {
    return this._schema.hasTrait(type);
  }

  resourceHasTrait(resource: any, trait: any): boolean {
    return this._schema.resourceHasTrait(resource, trait);
  }

  fields(resource: any): Map<string, any> {
    return this._mergedFields(resource);
  }

  cacheFields(resource: any): Map<string, any> {
    const type = getType(resource);
    const cached = this._cacheFieldsByType.get(type);
    if (cached) {
      return cached;
    }

    const cacheFields = mergedCacheFields(this._mergedFields(resource));
    this._cacheFieldsByType.set(type, cacheFields);
    return cacheFields;
  }

  transformation(field: any): unknown {
    return this._schema.transformation(field);
  }

  hashFn(field: any): unknown {
    return this._schema.hashFn(field);
  }

  derivation(field: any): unknown {
    return this._schema.derivation(field);
  }

  resource(resource: any): any {
    const schema = this._schema.resource(resource);
    const fields = this._mergedFields(resource);

    return {
      ...schema,
      fields: Array.from(fields.values()),
      cacheFields: this.cacheFields(resource),
    };
  }

  registerResources(schemas: any): void {
    this._schema.registerResources(schemas);
  }

  registerResource(schema: any): void {
    this._schema.registerResource(schema);
  }

  registerTransformation(transform: any): void {
    this._schema.registerTransformation(transform);
  }

  registerDerivation(derivation: any): void {
    this._schema.registerDerivation(derivation);
  }

  registerHashFn(hashFn: any): void {
    this._schema.registerHashFn(hashFn);
  }

  registerTrait(trait: any): void {
    this._schema.registerTrait?.(trait);
  }

  attributesDefinitionFor(resource: any): Record<string, any> {
    const type = getType(resource);
    const cached = this._attributesByType.get(type);
    if (cached) {
      return cached;
    }

    const attributes = this._schema.attributesDefinitionFor
      ? { ...this._schema.attributesDefinitionFor(resource) }
      : Object.create(null);
    Object.assign(attributes, this._fragmentDefinitionsFor(resource));

    this._attributesByType.set(type, attributes);
    return attributes;
  }

  relationshipsDefinitionFor(resource: any): unknown {
    return this._schema.relationshipsDefinitionFor?.(resource);
  }

  doesTypeExist(type: string): boolean {
    return this._schema.doesTypeExist?.(type) ?? this.hasResource({ type });
  }

  CAUTION_MEGA_DANGER_ZONE_registerExtension(extension: any): void {
    this._schema.CAUTION_MEGA_DANGER_ZONE_registerExtension?.(extension);
  }

  CAUTION_MEGA_DANGER_ZONE_resourceExtensions(resource: any): unknown {
    return this._schema.CAUTION_MEGA_DANGER_ZONE_resourceExtensions?.(resource);
  }

  CAUTION_MEGA_DANGER_ZONE_objectExtensions(
    field: any,
    resolvedType: any,
  ): unknown {
    return this._schema.CAUTION_MEGA_DANGER_ZONE_objectExtensions?.(
      field,
      resolvedType,
    );
  }

  CAUTION_MEGA_DANGER_ZONE_arrayExtensions(field: any): unknown {
    return this._schema.CAUTION_MEGA_DANGER_ZONE_arrayExtensions?.(field);
  }

  CAUTION_MEGA_DANGER_ZONE_hasExtension(extension: any): unknown {
    return this._schema.CAUTION_MEGA_DANGER_ZONE_hasExtension?.(extension);
  }
}
