const { Client } = require('pg');

async function clearAuth() {
  const client = new Client({
    host: 'db.dejyticzrexxwtlynnaq.supabase.co',
    port: 5432,
    database: 'postgres',
    user: 'postgres',
    password: 'MoGame#789123',
    ssl: {
      rejectUnauthorized: false
    }
  });

  try {
    await client.connect();
    console.log('Connected to database. Truncating whatsapp_auth_state...');
    await client.query('TRUNCATE TABLE whatsapp_auth_state;');
    console.log('Credentials cleared from database successfully.');
  } catch (err) {
    console.error('Error clearing database credentials:', err.message);
  } finally {
    await client.end();
  }
}

clearAuth();
