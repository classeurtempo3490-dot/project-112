# AppStack GitHub Pages + Supabase setup

The storefront is static-hosted by GitHub Pages. Supabase provides the shared product database, owner authentication, and image storage. The browser only receives the Supabase project URL and publishable key; database row-level security (RLS) is the security boundary.

## 1. Create and configure Supabase

1. Create a Supabase project and keep its database password private.
2. In **Authentication → Settings**, allow new users to sign up and enable email confirmation. Configure a trusted SMTP sender so confirmation emails are delivered reliably. Apply sensible authentication rate limits.
3. Open **SQL Editor** and run [`supabase-schema.sql`](./supabase-schema.sql).
4. Open the deployed site, choose **Create account**, and create the administrator's account with the chosen public username and email. Confirm the email, then sign in once. Do not reuse a password that has been shared in chat or elsewhere.
5. In **Authentication → Users**, copy this account's UUID. In the SQL Editor, replace the example UUID in the final commented `insert` statement in the schema with that UUID, uncomment those lines, and run them. This one protected row identifies the sole administrator. New public sign-ups remain customers; only this configured UUID can manage products.
6. In **Project Settings → API**, copy the Project URL and the **publishable** key (or legacy `anon` key). Put them in [`supabase-config.js`](./supabase-config.js).
7. In **Authentication → URL Configuration**, set the site URL to your GitHub Pages URL and add it to the allowed redirect URLs. During local testing, also allow `http://localhost:8000/**`.

Do not put a Supabase `service_role` or secret key in this website, in `supabase-config.js`, or in a public GitHub repository. The publishable/anon key is designed to be public; RLS policies in the SQL schema restrict what it can do.

## 2. Publish on GitHub Pages

1. Put `index.html`, `appstack.html`, `app.js`, `styles.css`, `supabase-config.js`, and `supabase-schema.sql` in the repository root.
2. In GitHub, open **Settings → Pages**, choose the branch and `/ (root)` folder, then save. No repository is created or published automatically by these local files.
3. Visit the generated HTTPS Pages URL. Anyone can create a customer account or browse the published catalog. Only the single UUID configured in `store_settings` can manage drafts, images, and published products.

The storefront currently displays the product's first image. Uploads are stored in a private `product-images` bucket. The site issues short-lived image links only for images attached to published products (or for the verified owner); draft images remain private. Only the authenticated, configured owner can upload or delete images.

## Local preview

From the folder containing the files, run `python3 -m http.server 8000`, then open `http://localhost:8000/`. Do not test by opening the HTML directly as a `file://` URL; Supabase authentication and browser security policies require an HTTP(S) origin.
