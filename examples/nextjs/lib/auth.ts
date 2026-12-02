import { firestoreAdapter, initFirestore } from "better-auth-firestore";
import { betterAuth } from "better-auth";
import { cert } from "firebase-admin/app";

const firebaseAdminCredentials = {
  projectId: process.env.FIREBASE_PROJECT_ID,
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY,
};
// Or use the service account path
// const firebaseAdminCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

// Next.js evaluates this module once per bundle (the auth route and proxy.ts),
// so initialize the Firebase app once and reuse it after that.
const db = initFirestore({
  credential: cert(firebaseAdminCredentials),
  projectId: process.env.FIREBASE_PROJECT_ID,
  name: "better-auth",
});

export const auth = betterAuth({
  database: firestoreAdapter(db),
  emailAndPassword: {
    enabled: true,
  },
  baseURL: process.env.BETTER_AUTH_URL,
  basePath: "/api/auth",
  secret: process.env.BETTER_AUTH_SECRET,
});

