const { Client } = require('pg');

const sql = `
-- Main messages table
CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  chat_name TEXT,
  sender_name TEXT,
  sender_number TEXT,
  message_type TEXT,
  body TEXT,
  timestamp BIGINT NOT NULL,
  from_me BOOLEAN DEFAULT FALSE,
  is_group BOOLEAN DEFAULT TRUE,
  is_content BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_id ON whatsapp_messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON whatsapp_messages(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_messages_is_content ON whatsapp_messages(is_content);

-- Auth state table (for multi-device session storage)
CREATE TABLE IF NOT EXISTS whatsapp_auth_state (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Broadcast guard table (prevents duplicate broadcasts)
CREATE TABLE IF NOT EXISTS broadcast_guard (
  id SERIAL PRIMARY KEY,
  operation_key TEXT NOT NULL,
  broadcast_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started',
  started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMP WITH TIME ZONE,
  run_id TEXT NOT NULL,
  groups_sent TEXT[] DEFAULT '{}',
  error_message TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_broadcast_guard_active_lock
  ON broadcast_guard(operation_key) WHERE status = 'started';

CREATE INDEX IF NOT EXISTS idx_broadcast_guard_key ON broadcast_guard(operation_key);

-- Pending responses table (for failed message delivery)
CREATE TABLE IF NOT EXISTS pending_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id TEXT NOT NULL,
  sender_number TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  response TEXT NOT NULL,
  response_type TEXT NOT NULL CHECK (response_type IN ('landing_page', 'video', 'agent')),
  retry_count INTEGER DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pending_responses_created_at
  ON pending_responses(created_at ASC);
`;

async function tryConnect(password) {
  const client = new Client({
    host: 'db.dejyticzrexxwtlynnaq.supabase.co',
    port: 5432,
    database: 'postgres',
    user: 'postgres',
    password: password,
    ssl: {
      rejectUnauthorized: false
    }
  });

  try {
    await client.connect();
    console.log(`Connection successful with password: ${password}`);
    console.log('Running migration SQL...');
    await client.query(sql);
    console.log('Migration completed successfully. All tables created.');
    await client.end();
    return true;
  } catch (err) {
    console.error(`Connection failed with password: ${password}. Error:`, err.message);
    try { await client.end(); } catch(e) {}
    return false;
  }
}

async function run() {
  console.log('Starting migration...');
  // Option 1: password is just MoGame#789123
  let success = await tryConnect('MoGame#789123');
  if (!success) {
    // Option 2: password is [MoGame#789123]
    console.log('Trying with brackets in password...');
    await tryConnect('[MoGame#789123]');
  }
}

run();
