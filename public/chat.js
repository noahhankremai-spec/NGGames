import { auth, db } from "./firebase.js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const authPanel = document.getElementById("authPanel");
const chatApp = document.getElementById("chatApp");
const authForm = document.getElementById("authForm");
const authStatus = document.getElementById("authStatus");
const appStatus = document.getElementById("appStatus");
const handleLabel = document.getElementById("handleLabel");
const authHeading = document.getElementById("authHeading");
const authSubmit = document.getElementById("authSubmit");
const switchAuth = document.getElementById("switchAuth");
const chatList = document.getElementById("chatList");
const messagesBox = document.getElementById("messages");
const conversationTitle = document.getElementById("conversationTitle");
const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const sendButton = document.getElementById("sendButton");

let registerMode = false;
let currentUser = null;
let currentProfile = null;
let selectedChat = null;
let chatCache = [];
let chatUnsubscribe = null;
let messagesUnsubscribe = null;
const profileCache = new Map();

function setStatus(element, message) {
  element.textContent = message;
}

function normalizeHandle(value) {
  return value.trim().replace(/^@/, "").toLowerCase();
}

switchAuth.addEventListener("click", () => {
  registerMode = !registerMode;
  handleLabel.classList.toggle("hidden", !registerMode);
  authHeading.textContent = registerMode ? "Create an account" : "Sign in";
  authSubmit.textContent = registerMode ? "Create account" : "Sign in";
  switchAuth.textContent = registerMode ? "Already have an account? Sign in" : "Create an account";
  setStatus(authStatus, "");
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus(authStatus, "Please wait...");

  const email = document.getElementById("emailInput").value.trim();
  const password = document.getElementById("passwordInput").value;

  try {
    if (registerMode) {
      const handle = normalizeHandle(document.getElementById("handleInput").value);

      if (!/^[a-z0-9_]{3,20}$/.test(handle)) {
        throw new Error("Use a handle with 3–20 letters, numbers, or underscores.");
      }

      const existing = await getDocs(query(
        collection(db, "users"),
        where("handle", "==", handle)
      ));

      if (!existing.empty) throw new Error("That handle is already taken.");

      const credential = await createUserWithEmailAndPassword(auth, email, password);
      const displayName = handle;

      await updateProfile(credential.user, { displayName });
      await setDoc(doc(db, "users", credential.user.uid), {
        uid: credential.user.uid,
        handle,
        displayName,
        createdAt: serverTimestamp()
      });

      currentProfile = { uid: credential.user.uid, handle, displayName };
      profileCache.set(credential.user.uid, currentProfile);
      setStatus(authStatus, "");
    } else {
      await signInWithEmailAndPassword(auth, email, password);
      setStatus(authStatus, "");
    }
  } catch (error) {
    setStatus(authStatus, error.message || "Could not sign in. Please try again.");
  }
});

onAuthStateChanged(auth, async (user) => {
  currentUser = user;

  if (!user) {
    if (chatUnsubscribe) chatUnsubscribe();
    if (messagesUnsubscribe) messagesUnsubscribe();
    chatUnsubscribe = null;
    messagesUnsubscribe = null;
    selectedChat = null;
    authPanel.classList.remove("hidden");
    chatApp.classList.add("hidden");
    return;
  }

  authPanel.classList.add("hidden");
  chatApp.classList.remove("hidden");

  try {
    const profileSnap = await getDoc(doc(db, "users", user.uid));
    currentProfile = profileSnap.exists()
      ? profileSnap.data()
      : { displayName: user.displayName || "Player", handle: "" };

    profileCache.set(user.uid, currentProfile);
    document.getElementById("playerName").textContent = currentProfile.displayName;
    document.getElementById("playerHandle").textContent =
      currentProfile.handle ? `@${currentProfile.handle}` : "";
    listenForChats();
  } catch (error) {
    setStatus(appStatus, "Could not load your profile: " + error.message);
  }
});

document.getElementById("signOut").addEventListener("click", () => signOut(auth));

async function findPlayer(handleValue) {
  const handle = normalizeHandle(handleValue);
  if (!handle) throw new Error("Enter a player handle.");

  const result = await getDocs(query(
    collection(db, "users"),
    where("handle", "==", handle)
  ));

  if (result.empty) throw new Error(`No player found with handle @${handle}.`);
  return result.docs[0].data();
}

async function getPlayerProfile(uid) {
  if (profileCache.has(uid)) return profileCache.get(uid);

  const snap = await getDoc(doc(db, "users", uid));
  const profile = snap.exists() ? snap.data() : { displayName: "Player" };
  profileCache.set(uid, profile);
  return profile;
}

function chatName(chat) {
  if (chat.type === "group") return chat.name || "Group chat";
  const otherUid = chat.members.find((uid) => uid !== currentUser.uid);
  return profileCache.get(otherUid)?.displayName || "Direct message";
}

function listenForChats() {
  if (chatUnsubscribe) chatUnsubscribe();

  const chatQuery = query(
    collection(db, "chats"),
    where("members", "array-contains", currentUser.uid)
  );

  chatUnsubscribe = onSnapshot(chatQuery, async (snapshot) => {
    chatCache = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));

    const otherIds = new Set();
    for (const chat of chatCache) {
      if (chat.type === "dm") {
        const otherUid = chat.members.find((uid) => uid !== currentUser.uid);
        if (otherUid) otherIds.add(otherUid);
      }
    }

    await Promise.all([...otherIds].map(getPlayerProfile));
    renderChatList();

    if (selectedChat) {
      const latest = chatCache.find((chat) => chat.id === selectedChat.id);
      if (latest) {
        selectedChat = latest;
        conversationTitle.textContent = chatName(latest);
      }
    }
  }, (error) => {
    setStatus(appStatus, "Could not load chats: " + error.message);
  });
}

function renderChatList() {
  chatList.replaceChildren();

  chatCache.sort((a, b) =>
    (b.lastMessageAt?.toMillis?.() || 0) - (a.lastMessageAt?.toMillis?.() || 0)
  );

  if (chatCache.length === 0) {
    const note = document.createElement("p");
    note.className = "small-note";
    note.textContent = "No chats yet. Start a DM or create a group.";
    chatList.append(note);
    return;
  }

  for (const chat of chatCache) {
    const button = document.createElement("button");
    button.type = "button";
    button.classList.toggle("selected", selectedChat?.id === chat.id);

    const name = document.createElement("strong");
    name.textContent = chatName(chat);

    const preview = document.createElement("span");
    preview.className = "chat-preview";
    preview.textContent = chat.lastMessage || "No messages yet";

    button.append(name, preview);
    button.addEventListener("click", () => openChat(chat));
    chatList.append(button);
  }
}

async function openChat(chat) {
  selectedChat = chat;
  conversationTitle.textContent = chatName(chat);
  messageInput.disabled = false;
  sendButton.disabled = false;
  setStatus(appStatus, "");
  renderChatList();

  if (messagesUnsubscribe) messagesUnsubscribe();

  messagesBox.replaceChildren();
  const messagesQuery = query(
    collection(db, "chats", chat.id, "messages"),
    orderBy("createdAt", "asc")
  );

  messagesUnsubscribe = onSnapshot(messagesQuery, (snapshot) => {
    messagesBox.replaceChildren();

    if (snapshot.empty) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "No messages yet. Send the first one.";
      messagesBox.append(empty);
      return;
    }

    for (const item of snapshot.docs) {
      const data = item.data();
      const bubble = document.createElement("article");
      bubble.className = "message";
      if (data.senderId === currentUser.uid) bubble.classList.add("mine");

      const author = document.createElement("span");
      author.className = "message-author";
      author.textContent = data.senderId === currentUser.uid
        ? "You"
        : (data.senderName || "Player");

      const text = document.createElement("div");
      text.className = "message-text";
      text.textContent = data.text;

      bubble.append(author, text);
      messagesBox.append(bubble);
    }

    messagesBox.scrollTop = messagesBox.scrollHeight;
  }, (error) => {
    setStatus(appStatus, "Could not load messages: " + error.message);
  });
}

document.getElementById("dmForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus(appStatus, "Finding player...");

  try {
    const player = await findPlayer(document.getElementById("dmHandle").value);
    if (player.uid === currentUser.uid) throw new Error("You can’t DM yourself.");

    let chat = chatCache.find((item) =>
      item.type === "dm" &&
      item.members.includes(currentUser.uid) &&
      item.members.includes(player.uid)
    );

    if (!chat) {
      const ref = await addDoc(collection(db, "chats"), {
        type: "dm",
        name: "",
        members: [currentUser.uid, player.uid],
        lastMessage: "",
        createdAt: serverTimestamp(),
        lastMessageAt: serverTimestamp()
      });
      chat = {
        id: ref.id,
        type: "dm",
        members: [currentUser.uid, player.uid],
        lastMessage: ""
      };
    }

    await getPlayerProfile(player.uid);
    openChat(chat);
    document.getElementById("dmHandle").value = "";
    setStatus(appStatus, "");
  } catch (error) {
    setStatus(appStatus, error.message || "Could not start the DM.");
  }
});

document.getElementById("groupForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus(appStatus, "Creating group...");

  try {
    const name = document.getElementById("groupName").value.trim();
    const handles = document.getElementById("groupHandles").value
      .split(",")
      .map(normalizeHandle)
      .filter(Boolean);

    if (!name) throw new Error("Enter a group name.");
    if (handles.length === 0) throw new Error("Enter at least one member handle.");

    const members = new Set([currentUser.uid]);

    for (const handle of handles) {
      const player = await findPlayer(handle);
      members.add(player.uid);
    }

    if (members.size < 2) throw new Error("Add at least one other player.");
    if (members.size > 30) throw new Error("A group can have up to 30 members.");

    const memberList = [...members];
    const ref = await addDoc(collection(db, "chats"), {
      type: "group",
      name,
      members: memberList,
      lastMessage: "",
      createdAt: serverTimestamp(),
      lastMessageAt: serverTimestamp()
    });

    openChat({ id: ref.id, type: "group", name, members: memberList });
    document.getElementById("groupName").value = "";
    document.getElementById("groupHandles").value = "";
    setStatus(appStatus, "");
  } catch (error) {
    setStatus(appStatus, error.message || "Could not create the group.");
  }
});

messageForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const text = messageInput.value.trim();
  if (!text || !selectedChat) return;

  messageInput.value = "";

  try {
    await addDoc(collection(db, "chats", selectedChat.id, "messages"), {
      senderId: currentUser.uid,
      senderName: currentProfile?.displayName || "Player",
      text,
      createdAt: serverTimestamp()
    });

    await updateDoc(doc(db, "chats", selectedChat.id), {
      lastMessage: text.slice(0, 120),
      lastMessageAt: serverTimestamp()
    });
  } catch (error) {
    setStatus(appStatus, "Message could not be sent: " + error.message);
  }
});
