import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT_DIR, 'cms-data');

const VALID_COLLECTIONS = new Set(['themes', 'shaderPresets', 'scenarios', 'pieceLore']);

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

async function writeJsonAtomic(filePath, data) {
  const tmp = `${filePath}.tmp.${process.pid}`;
  await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await fs.rename(tmp, filePath);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function parseBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function validateAgainstSchema(schemaCollection, item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return 'Payload must be a JSON object.';
  }
  for (const field of schemaCollection.fields || []) {
    const val = item[field.key];
    if (field.required && (val === undefined || val === null || val === '')) {
      return `Missing required field "${field.key}".`;
    }
    if (val !== undefined && field.type === 'number') {
      if (typeof val !== 'number' || Number.isNaN(val)) {
        return `Field "${field.key}" must be a number.`;
      }
      if (field.min !== undefined && val < field.min) {
        return `Field "${field.key}" must be >= ${field.min}.`;
      }
      if (field.max !== undefined && val > field.max) {
        return `Field "${field.key}" must be <= ${field.max}.`;
      }
    }
    if (val !== undefined && field.type === 'color' && typeof val === 'string') {
      if (!/^#[0-9a-fA-F]{6}$/.test(val)) {
        return `Field "${field.key}" must be a 6-digit hex color.`;
      }
    }
  }
  return null;
}

/**
 * Handles `/api/cms/*` REST requests against the local JSON Headless CMS store.
 */
export async function handleCmsRequest(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/cms')) {
    return false;
  }

  const subPath = url.pathname.replace(/^\/api\/cms\/?/, '');
  const parts = subPath ? subPath.split('/').filter(Boolean) : [];
  const method = (req.method || 'GET').toUpperCase();

  try {
    if (method === 'GET' && parts[0] === 'schema' && parts.length === 1) {
      const schema = await readJson(path.join(DATA_DIR, 'schema.json'));
      sendJson(res, 200, schema);
      return true;
    }

    if (method === 'GET' && parts[0] === 'export' && parts.length === 1) {
      const schema = await readJson(path.join(DATA_DIR, 'schema.json'));
      const collections = {};
      for (const name of VALID_COLLECTIONS) {
        collections[name] = await readJson(path.join(DATA_DIR, `${name}.json`));
      }
      sendJson(res, 200, { schema, collections });
      return true;
    }

    if (parts[0] === 'collections' && parts[1] && VALID_COLLECTIONS.has(parts[1])) {
      const collectionName = parts[1];
      const filePath = path.join(DATA_DIR, `${collectionName}.json`);
      const schema = await readJson(path.join(DATA_DIR, 'schema.json'));
      const collectionSchema = schema.collections[collectionName];
      const items = await readJson(filePath);

      if (method === 'GET' && parts.length === 2) {
        sendJson(res, 200, { collection: collectionName, items });
        return true;
      }

      if (method === 'GET' && parts.length === 3) {
        const found = items.find((entry) => entry.id === parts[2]);
        if (!found) {
          sendJson(res, 404, { error: `Entry "${parts[2]}" not found in "${collectionName}".` });
          return true;
        }
        sendJson(res, 200, found);
        return true;
      }

      if (method === 'POST' && parts.length === 2) {
        const body = await parseBody(req);
        if (!body.id && typeof body.name === 'string') {
          body.id = body.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '');
        }
        const err = validateAgainstSchema(collectionSchema, body);
        if (err) {
          sendJson(res, 400, { error: err });
          return true;
        }
        if (items.some((entry) => entry.id === body.id)) {
          sendJson(res, 409, { error: `Entry with id "${body.id}" already exists.` });
          return true;
        }
        const updated = [...items, body];
        await writeJsonAtomic(filePath, updated);
        sendJson(res, 201, body);
        return true;
      }

      if (method === 'PUT' && parts.length === 3) {
        const idx = items.findIndex((entry) => entry.id === parts[2]);
        if (idx === -1) {
          sendJson(res, 404, { error: `Entry "${parts[2]}" not found in "${collectionName}".` });
          return true;
        }
        const body = await parseBody(req);
        const merged = { ...items[idx], ...body, id: parts[2] };
        const err = validateAgainstSchema(collectionSchema, merged);
        if (err) {
          sendJson(res, 400, { error: err });
          return true;
        }
        const updated = [...items];
        updated[idx] = merged;
        await writeJsonAtomic(filePath, updated);
        sendJson(res, 200, merged);
        return true;
      }

      if (method === 'DELETE' && parts.length === 3) {
        const idx = items.findIndex((entry) => entry.id === parts[2]);
        if (idx === -1) {
          sendJson(res, 404, { error: `Entry "${parts[2]}" not found in "${collectionName}".` });
          return true;
        }
        if (items.length <= 1) {
          sendJson(res, 400, { error: `Cannot delete the last entry in "${collectionName}".` });
          return true;
        }
        const updated = items.filter((entry) => entry.id !== parts[2]);
        await writeJsonAtomic(filePath, updated);
        sendJson(res, 200, { deleted: parts[2] });
        return true;
      }
    }

    sendJson(res, 404, { error: `Unknown CMS endpoint: ${url.pathname}` });
    return true;
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'CMS internal error' });
    return true;
  }
}
