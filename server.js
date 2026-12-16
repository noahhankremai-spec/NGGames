require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const cookie = require("cookie");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit").rateLimit;
const Database = require("better-sqlite3");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error("Set JWT_SECRET in .env to a random secret of at least 32 characters.");
}

const dbFile = process.env.DB_FILE || "./data/nggames.sqlite";
fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });

const db = new Database(dbFile);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    handle TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('dm', 'group')),
    name TEXT NOT NULL DEFAULT '',
    dm_key TEXT UNIQUE,
    last_message TEXT NOT NULL DEFAULT '',
    last_message_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_members (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id),
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS messages_chat_time
    ON messages(chat_id, created_at);
`);

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'", "ws:", "wss:"],
      frameSrc: ["'self'", "https:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"]
    }
  }
}));
app.use(express.json({ limit: "20kb" }));
app.use(cookieParser());

const publicDir = path.join(__dirname, "public");
const sessionCookie = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/",
  maxAge: 7 * 24 * 60 * 60 * 1000
};

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: true,
  legacyHeaders: false
});

function normalizeHandle(value) {
  return String(value || "").trim().replace(/^@/, "").toLowerCase();
}

function publicUser(user) {
  return { id: user.id, handle: user.handle };
}

function createSession(res, user) {
  const token = jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: "7d" });
  res.cookie("ng_session", token, sessionCookie);
}

function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.ng_session;
    if (!token) return res.status(401).json({ error: "Please sign in." });

    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare(
      "SELECT id, email, handle FROM users WHERE id = ?"
    ).get(payload.sub);

    if (!user) return res.status(401).json({ error: "Please sign in again." });

    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: "Your sign-in expired. Please sign in again." });
  }
}

function getChatSummary(chatId, userId) {
  return db.prepare(`
    SELECT
      c.id,
      c.type,
      c.name,
      c.last_message AS lastMessage,
      c.last_message_at AS lastMessageAt,
      CASE
        WHEN c.type = 'group' THEN c.name
        ELSE (
          SELECT u.handle
          FROM chat_members cm2
          JOIN users u ON u.id = cm2.user_id
          WHERE cm2.chat_id = c.id AND cm2.user_id != ?
          LIMIT 1
        )
      END AS title
    FROM chats c
    JOIN chat_members cm ON cm.chat_id = c.id
    WHERE c.id = ? AND cm.user_id = ?
  `).get(userId, chatId, userId);
}

app.post("/api/register", authLimiter, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const handle = normalizeHandle(req.body?.handle);
  const password = String(req.body?.password || "");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (!/^[a-z0-9_]{3,20}$/.test(handle)) {
    return res.status(400).json({
      error: "Handles must be 3–20 characters: letters, numbers, or underscores."
    });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "Use a password with at least 8 characters." });
  }

  try {
    if (db.prepare("SELECT id FROM users WHERE email = ? OR handle = ?").get(email, handle)) {
      return res.status(409).json({ error: "That email or handle is already in use." });
    }

    const user = {
      id: randomUUID(),
      email,
      handle,
      passwordHash: await bcrypt.hash(password, 12),
      createdAt: Date.now()
    };

    db.prepare(`
      INSERT INTO users (id, email, handle, password_hash, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(user.id, user.email, user.handle, user.passwordHash, user.createdAt);

    createSession(res, user);
    res.status(201).json({ user: publicUser(user) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Could not create the account." });
  }
});

app.post("/api/login", authLimiter, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  try {
    const user = db.prepare(
      "SELECT id, email, handle, password_hash AS passwordHash FROM users WHERE email = ?"
    ).get(email);

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }

    createSession(res, user);
    res.json({ user: publicUser(user) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Could not sign in." });
  }
});

app.post("/api/logout", (_req, res) => {
  res.clearCookie("ng_session", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/"
  });
  res.json({ ok: true });
});

app.get("/api/me", requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

app.get("/api/chats", requireAuth, (req, res) => {
  const chats = db.prepare(`
    SELECT
      c.id,
      c.type,
      c.name,
      c.last_message AS lastMessage,
      c.last_message_at AS lastMessageAt,
      CASE
        WHEN c.type = 'group' THEN c.name
        ELSE (
          SELECT u.handle
          FROM chat_members cm2
          JOIN users u ON u.id = cm2.user_id
          WHERE cm2.chat_id = c.id AND cm2.user_id != ?
          LIMIT 1
        )
      END AS title
    FROM chats c
    JOIN chat_members cm ON cm.chat_id = c.id
    WHERE cm.user_id = ?
    ORDER BY c.last_message_at DESC
  `).all(req.user.id, req.user.id);

  res.json({ chats });
});

app.post("/api/chats/dm", requireAuth, (req, res) => {
  const handle = normalizeHandle(req.body?.handle);

  if (!handle) return res.status(400).json({ error: "Enter a player handle." });

  const other = db.prepare(
    "SELECT id, handle FROM users WHERE handle = ?"
  ).get(handle);

  if (!other) return res.status(404).json({ error: `Player @${handle} was not found.` });
  if (other.id === req.user.id) {
    return res.status(400).json({ error: "You can’t start a DM with yourself." });
  }

  const dmKey = [req.user.id, other.id].sort().join(":");
  const now = Date.now();

  try {
    const createOrFind = db.transaction(() => {
      const existing = db.prepare("SELECT id FROM chats WHERE dm_key = ?").get(dmKey);
      if (existing) return existing.id;

      const chatId = randomUUID();
      db.prepare(`
        INSERT INTO chats (id, type, dm_key, last_message_at, created_at)
        VALUES (?, 'dm', ?, ?, ?)
      `).run(chatId, dmKey, now, now);

      const addMember = db.prepare(
        "INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)"
      );
      addMember.run(chatId, req.user.id, now);
      addMember.run(chatId, other.id, now);
      return chatId;
    });

    const chatId = createOrFind();
    res.json({ chat: getChatSummary(chatId, req.user.id) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Could not start that DM." });
  }
});

app.post("/api/chats/group", requireAuth, (req, res) => {
  const name = String(req.body?.name || "").trim();
  const handles = req.body?.handles;

  if (!name || name.length > 50) {
    return res.status(400).json({ error: "Group names must be 1–50 characters." });
  }
  if (!Array.isArray(handles) || handles.length === 0 || handles.length > 29) {
    return res.status(400).json({ error: "Enter 1–29 member handles." });
  }

  const memberIds = new Set([req.user.id]);

  for (const value of handles) {
    const handle = normalizeHandle(value);
    if (!handle) continue;

    const user = db.prepare("SELECT id FROM users WHERE handle = ?").get(handle);
    if (!user) return res.status(404).json({ error: `Player @${handle} was not found.` });
    memberIds.add(user.id);
  }

  if (memberIds.size < 2) {
    return res.status(400).json({ error: "Add at least one other player." });
  }

  const chatId = randomUUID();
  const now = Date.now();

  try {
    const createGroup = db.transaction(() => {
      db.prepare(`
        INSERT INTO chats (id, type, name, last_message_at, created_at)
        VALUES (?, 'group', ?, ?, ?)
      `).run(chatId, name, now, now);

      const addMember = db.prepare(
        "INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)"
      );

      for (const userId of memberIds) {
        addMember.run(chatId, userId, now);
      }
    });

    createGroup();
    res.status(201).json({ chat: getChatSummary(chatId, req.user.id) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Could not create the group." });
  }
});

app.get("/api/chats/:chatId/messages", requireAuth, (req, res) => {
  const member = db.prepare(
    "SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?"
  ).get(req.params.chatId, req.user.id);

  if (!member) return res.status(404).json({ error: "Chat not found." });

  const messages = db.prepare(`
    SELECT
      m.id,
      m.chat_id AS chatId,
      m.sender_id AS senderId,
      u.handle AS senderName,
      m.text,
      m.created_at AS createdAt
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.chat_id = ?
    ORDER BY m.created_at DESC
    LIMIT 100
  `).all(req.params.chatId).reverse();

  res.json({ messages });
});

io.use((socket, next) => {
  try {
    const cookies = cookie.parse(socket.handshake.headers.cookie || "");
    const token = cookies.ng_session;
    if (!token) return next(new Error("Sign in required."));

    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare("SELECT id FROM users WHERE id = ?").get(payload.sub);
    if (!user) return next(new Error("Sign in required."));

    socket.data.userId = user.id;
    next();
  } catch {
    next(new Error("Sign in required."));
  }
});

io.on("connection", (socket) => {
  const userId = socket.data.userId;
  socket.join(`user:${userId}`);

  socket.on("chat:join", (chatId, acknowledge) => {
    const member = db.prepare(
      "SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?"
    ).get(chatId, userId);

    if (!member) {
      if (typeof acknowledge === "function") acknowledge({ ok: false });
      return;
    }

    socket.join(`chat:${chatId}`);
    if (typeof acknowledge === "function") acknowledge({ ok: true });
  });

  socket.on("chat:leave", (chatId) => {
    if (typeof chatId === "string") socket.leave(`chat:${chatId}`);
  });

  socket.on("message:send", (data, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const chatId = String(data?.chatId || "");
    const text = String(data?.text || "").trim();

    if (!chatId || !text || text.length > 2000) {
      reply({ ok: false, error: "Messages must be 1–2000 characters." });
      return;
    }

    const now = Date.now();
    if (now - (socket.data.lastMessageAt || 0) < 500) {
      reply({ ok: false, error: "Please wait a moment before sending another message." });
      return;
    }

    const member = db.prepare(
      "SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?"
    ).get(chatId, userId);

    if (!member) {
      reply({ ok: false, error: "You are not a member of that chat." });
      return;
    }

    try {
      const sender = db.prepare("SELECT handle FROM users WHERE id = ?").get(userId);
      const message = {
        id: randomUUID(),
        chatId,
        senderId: userId,
        senderName: sender.handle,
        text,
        createdAt: now
      };

      db.prepare(`
        INSERT INTO messages (id, chat_id, sender_id, text, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(message.id, chatId, userId, text, now);

      db.prepare(`
        UPDATE chats SET last_message = ?, last_message_at = ? WHERE id = ?
      `).run(text.slice(0, 120), now, chatId);

      socket.data.lastMessageAt = now;
      io.to(`chat:${chatId}`).emit("message:new", message);

      const members = db.prepare(
        "SELECT user_id FROM chat_members WHERE chat_id = ?"
      ).all(chatId);

      for (const memberRow of members) {
        io.to(`user:${memberRow.user_id}`).emit("chat:updated", { chatId });
      }

      reply({ ok: true });
    } catch (error) {
      console.error(error);
      reply({ ok: false, error: "Could not send the message." });
    }
  });
});

app.use(express.static(publicDir));

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`NGGames is running on port ${PORT}`);
});
