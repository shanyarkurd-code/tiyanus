import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut,
  indexedDBLocalPersistence, browserLocalPersistence, initializeAuth, browserPopupRedirectResolver } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, setDoc, collection, onSnapshot,
  getDocs, writeBatch, waitForPendingWrites, terminate, clearIndexedDbPersistence } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const CFG = {"apiKey":"AIzaSyBYtQ9Iw38y6PgI6scL8avxO2SsNROBsX0","authDomain":"tiyanus-c8c75.firebaseapp.com","projectId":"tiyanus-c8c75",
  "storageBucket":"tiyanus-c8c75.firebasestorage.app","messagingSenderId":"239223742688","appId":"1:239223742688:web:0f14f21dd7baad5e6e7085"};

const app = initializeApp(CFG);
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence], popupRedirectResolver: browserPopupRedirectResolver });
let db = null;
function getDb(){
  if(!db){
    try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), ignoreUndefinedProperties: true }); }
    catch(e){ db = initializeFirestore(app, { ignoreUndefinedProperties: true }); }
  }
  return db;
}

let hooks = {}, unsubs = [], user = null, pend = { notes: false, folders: false, meta: false }, fromCache = { notes: true, folders: true, meta: true };

function status(){
  if(!user) return;
  const waiting = pend.notes || pend.folders || pend.meta;
  const offline = fromCache.notes && fromCache.folders;
  hooks.onStatus && hooks.onStatus(waiting ? (navigator.onLine ? "uploading" : "offline") : offline && !navigator.onLine ? "offline" : "synced");
}
addEventListener("online", status); addEventListener("offline", status);

function listen(u){
  unsubs.forEach(f => f()); unsubs = [];
  if(!u) return;
  const d = getDb(), base = "users/" + u.uid;
  ["notes", "folders"].forEach(kind => {
    unsubs.push(onSnapshot(collection(d, base + "/" + kind), { includeMetadataChanges: true }, snap => {
      pend[kind] = snap.metadata.hasPendingWrites; fromCache[kind] = snap.metadata.fromCache;
      const ch = snap.docChanges().filter(c => c.type !== "removed" && !c.doc.metadata.hasPendingWrites).map(c => c.doc.data());
      if(ch.length || !hooks["_got_" + kind]){ hooks["_got_" + kind] = true; hooks.onDocs && hooks.onDocs(kind, ch, snap.size); }
      status();
    }, err => hooks.onError && hooks.onError(String(err && err.code || err))));
  });
  unsubs.push(onSnapshot(doc(d, base + "/meta/settings"), { includeMetadataChanges: true }, s => {
    pend.meta = s.metadata.hasPendingWrites; fromCache.meta = s.metadata.fromCache;
    if(s.exists() && !s.metadata.hasPendingWrites) hooks.onSettings && hooks.onSettings(s.data());
    status();
  }, () => {}));
}

const Cloud = {
  init(h){
    hooks = h || {};
    onAuthStateChanged(auth, u => {
      user = u; hooks._got_notes = hooks._got_folders = false;
      hooks.onUser && hooks.onUser(u ? { uid: u.uid, email: u.email, name: u.displayName, photo: u.photoURL } : null);
      listen(u); status();
    });
  },
  user(){ return user ? { uid: user.uid, email: user.email, name: user.displayName } : null; },
  async signInPopup(){
    const p = new GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
    return signInWithPopup(auth, p);
  },
  /* used by auth.html: returns the Google ID token so the Android app can sign itself in */
  async popupToken(){
    const p = new GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
    const r = await signInWithPopup(auth, p);
    const c = GoogleAuthProvider.credentialFromResult(r);
    const out = { idToken: c && c.idToken, accessToken: c && c.accessToken, email: r.user.email };
    try { await signOut(auth); } catch(e){}
    return out;
  },
  async signInWithToken(idToken, accessToken){
    return signInWithCredential(auth, GoogleAuthProvider.credential(idToken || null, accessToken || null));
  },
  put(kind, id, data){
    if(!user) return;
    setDoc(doc(getDb(), "users/" + user.uid + "/" + kind + "/" + id), data).catch(e => hooks.onError && hooks.onError(String(e && e.code || e)));
    pend[kind === "meta" ? "meta" : kind] = true; status();
  },
  async flushed(ms){
    if(!user) return true;
    return Promise.race([waitForPendingWrites(getDb()).then(() => true), new Promise(r => setTimeout(() => r(false), ms || 6000))]);
  },
  async signOut(){
    listen(null);
    try { await signOut(auth); } catch(e){}
    try { if(db){ await terminate(db); await clearIndexedDbPersistence(db); } } catch(e){}
    db = null;
  },
  async deleteAccount(){
    if(!user) return;
    const d = getDb(), base = "users/" + user.uid;
    for(const kind of ["notes", "folders", "meta"]){
      const s = await getDocs(collection(d, base + "/" + kind));
      let b = writeBatch(d), n = 0;
      for(const x of s.docs){ b.delete(x.ref); if(++n === 400){ await b.commit(); b = writeBatch(d); n = 0; } }
      if(n) await b.commit();
    }
    listen(null);
    await user.delete();
    try { if(db){ await terminate(db); await clearIndexedDbPersistence(db); } } catch(e){}
    db = null;
  }
};
window.Cloud = Cloud;
window.dispatchEvent(new Event("cloudready"));
