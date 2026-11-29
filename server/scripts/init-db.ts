import { Client } from 'pg';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const initDb = async () => {
  if (!process.env.DATABASE_URL) {
    console.error('Error: DATABASE_URL is not defined in .env');
    process.exit(1);
  }

  // Base cible = celle de DATABASE_URL (jamais un nom en dur : une base
  // jetable ne doit pas faire créer ou toucher la base de dev). La création
  // passe par la base système `postgres` du même serveur.
  const targetUrl = new URL(process.env.DATABASE_URL);
  const dbName = decodeURIComponent(targetUrl.pathname.slice(1));
  if (!dbName) {
    console.error('Error: DATABASE_URL does not name a database');
    process.exit(1);
  }
  const adminUrl = new URL(targetUrl.toString());
  adminUrl.pathname = '/postgres';
  const client = new Client({ connectionString: adminUrl.toString() });

  try {
    await client.connect();

    // Check if db exists
    const res = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (res.rowCount === 0) {
        console.log(`Creating database ${dbName}...`);
        // Identifiant cité : CREATE DATABASE n'accepte pas de paramètre lié.
        await client.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
        console.log(`Database ${dbName} created.`);
    } else {
        console.log(`Database ${dbName} already exists.`);
    }
    await client.end();

    // Connect to the new database to create the base users table
    const dbClient = new Client({
      connectionString: process.env.DATABASE_URL,
    });

    await dbClient.connect();

    // Enable UUID extension
    await dbClient.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    console.log('UUID extension enabled.');

    // Check if users table exists
    const tableCheck = await dbClient.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables
        WHERE table_name = 'users'
      )
    `);

    if (!tableCheck.rows[0].exists) {
      console.log('Creating base users table...');
      await dbClient.query(`
        CREATE TABLE users (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          email TEXT UNIQUE NOT NULL,
          phone TEXT,
          first_name TEXT,
          last_name TEXT,
          profession VARCHAR(150),
          informations TEXT,
          role TEXT DEFAULT 'user' CHECK (role IN ('user', 'admin')),
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )
      `);
      console.log('Base users table created.');

      // Create the update_updated_at_column function
      await dbClient.query(`
        CREATE OR REPLACE FUNCTION update_updated_at_column()
        RETURNS TRIGGER AS $$
        BEGIN
          NEW.updated_at = NOW();
          RETURN NEW;
        END;
        $$ language 'plpgsql'
      `);

      // Add trigger for users table
      await dbClient.query(`
        CREATE TRIGGER update_users_updated_at
          BEFORE UPDATE ON users
          FOR EACH ROW
          EXECUTE FUNCTION update_updated_at_column()
      `);
      console.log('Users table trigger created.');
    } else {
      console.log('Users table already exists.');
    }

    await dbClient.end();
    console.log('\n✅ Database initialization complete!');
    console.log('Next step: Run migrations with `npm run migrate`');

  } catch (err) {
    console.error('Error initializing database:', err);
    process.exit(1);
  }
};

initDb();
