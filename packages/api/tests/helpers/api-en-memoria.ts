/**
 * El API COMPLETO (Express + Parse Server) contra un Mongo en memoria, para
 * pruebas de integración.
 *
 * Por qué: las de integración pegaban a un API corriendo en localhost:3006, que
 * en dev usa la base de PRODUCCIÓN. Escribían alumnos y grupos de prueba en ella
 * y necesitaban la master key escrita en el test. Aquí cada corrida arranca su
 * propio Mongo vacío, con llaves inventadas, y lo tira al terminar: no toca nada
 * real, no depende de que haya un `yarn dev` y no deja basura si falla a medias.
 *
 * Uso:
 *   const api = await arrancarApiEnMemoria();   // en beforeAll
 *   await fetch(`${api.url}/api/...`)
 *   await api.detener();                         // en afterAll
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { sembrarPoliticas } from './politicas';

export interface ApiEnMemoria {
  /** Raíz del servidor, sin barra final: `${url}/api/...`. */
  url: string;
  detener: () => Promise<void>;
}

/** Un puerto libre: Parse necesita saber su propia URL ANTES de arrancar. */
async function puertoLibre(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((ok) => s.close(() => ok()));
  return port;
}

/**
 * Lo que la config lee del entorno se fija ANTES de importar el API: `dotenv`
 * no pisa lo que ya está definido, así que el `.env` (con la base real) no
 * llega a usarse. Las S3_* vacías dejan los archivos en GridFS del Mongo en
 * memoria en vez del bucket real.
 */
function fijarEntorno(databaseURI: string, port: number) {
  Object.assign(process.env, {
    NODE_ENV: 'development',
    DATABASE_URI: databaseURI,
    APP_ID: `prueba-${randomBytes(4).toString('hex')}`,
    MASTER_KEY: randomBytes(24).toString('hex'),
    PORT: String(port),
    SERVER_URL: `http://127.0.0.1:${port}/parse`,
    S3_BUCKET: '',
    S3_REGION: '',
    S3_ACCESS_KEY_ID: '',
    S3_SECRET_ACCESS_KEY: '',
    MAILERSEND_API_KEY: '',
    // Los logs de Parse, fuera del repo.
    PARSE_SERVER_LOGS_FOLDER: join(tmpdir(), 'tc2005b-pruebas-parse-logs'),
  });
}

/**
 * Arrancar tarda unos segundos (mongod, y Parse creando el esquema en la base
 * vacía), pero con la suite entera corriendo en paralelo puede pasar de los
 * 10 s que mongod trae por defecto. Pásalo como tiempo límite del `beforeAll`.
 */
export const TIEMPO_ARRANQUE = 120_000;

export async function arrancarApiEnMemoria(): Promise<ApiEnMemoria> {
  const mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60_000 } });
  const port = await puertoLibre();
  fijarEntorno(mongo.getUri('prueba'), port);

  const [{ default: app, finalize }, { initializeParseServer }, { config }, { default: Parse }] = await Promise.all([
    import('../../src/app.js'),
    import('../../src/config/parse.js'),
    import('../../src/config/index.js'),
    import('parse/node.js'),
  ]);
  await import('../../src/models/index.js');

  const parseServer = await initializeParseServer();
  app.use(config.parseMount, parseServer.app);
  finalize();

  Parse.initialize(config.appId, undefined, config.masterKey);
  (Parse as unknown as { serverURL: string }).serverURL = config.serverURL;

  const server: Server = await new Promise((ok) => {
    const s = app.listen(port, '127.0.0.1', () => ok(s));
  });
  await sembrarPoliticas();

  return {
    url: `http://127.0.0.1:${port}`,
    detener: async () => {
      // `handleShutdown` cierra el servidor HTTP que crea Parse cuando arranca
      // solo; aquí lo monta Express, así que se le da el nuestro y cierra éste
      // y las conexiones a Mongo en orden.
      parseServer.server = server;
      await parseServer.handleShutdown();
      await mongo.stop();
    },
  };
}
