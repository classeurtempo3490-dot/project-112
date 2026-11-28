-- Run this once in the Supabase SQL Editor for a new AppStack project.
-- Create the owner account in Supabase Auth first, then replace the UUID below
-- with that account's user ID from Authentication > Users.

create table if not exists public.store_settings (
	id boolean primary key default true check (id),
	owner_user_id uuid not null references auth.users(id) on delete restrict
);

create table if not exists public.products (
	id uuid primary key,
	title text not null check (length(trim(title)) between 1 and 160),
	description text not null default '' check (length(description) <= 5000),
	price numeric(12, 2) check (price is null or price >= 0),
	currency text not null default 'EUR'
		check (currency in ('EUR', 'USD', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY')),
	sku text check (sku is null or length(sku) <= 80),
	images jsonb not null default '[]'::jsonb
		check (
			case when jsonb_typeof(images) = 'array'
				then jsonb_array_length(images) <= 5
				else false
			end
		),
	status text not null default 'draft' check (status in ('draft', 'published')),
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	check (currency <> 'JPY' or price is null or price = trunc(price)),
	check (
		status <> 'published'
		or (
			length(trim(description)) > 0
			and price is not null
			and price > 0
			and case when jsonb_typeof(images) = 'array'
				then jsonb_array_length(images) > 0
				else false
			end
		)
	)
);

create or replace function public.is_store_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select exists (
		select 1
		from public.store_settings
		where id = true and owner_user_id = (select auth.uid())
	);
$$;

revoke all on function public.is_store_owner() from public;
grant execute on function public.is_store_owner() to anon, authenticated;

alter table public.store_settings enable row level security;
alter table public.products enable row level security;
revoke all on table public.store_settings from public, anon, authenticated;
revoke all on table public.products from public, anon, authenticated;
grant select on public.products to anon;
grant select, insert, update, delete on public.products to authenticated;

drop policy if exists "Anyone can read published products" on public.products;
create policy "Anyone can read published products"
	on public.products for select to anon
	using (status = 'published');

drop policy if exists "Signed-in users can read public products and owner can read all" on public.products;
create policy "Signed-in users can read public products and owner can read all"
	on public.products for select to authenticated
	using (status = 'published' or (select public.is_store_owner()));

drop policy if exists "Owner can insert products" on public.products;
create policy "Owner can insert products"
	on public.products for insert to authenticated
	with check ((select public.is_store_owner()));

drop policy if exists "Owner can update products" on public.products;
create policy "Owner can update products"
	on public.products for update to authenticated
	using ((select public.is_store_owner()))
	with check ((select public.is_store_owner()));

drop policy if exists "Owner can delete products" on public.products;
create policy "Owner can delete products"
	on public.products for delete to authenticated
	using ((select public.is_store_owner()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
	'product-images',
	'product-images',
	false,
	10485760,
	array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do update
set public = excluded.public,
	file_size_limit = excluded.file_size_limit,
	allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Owner can read product image objects" on storage.objects;
drop policy if exists "Store can read published images and owner can read all image objects" on storage.objects;
create policy "Store can read published images and owner can read all image objects"
	on storage.objects for select to anon, authenticated
	using (
		bucket_id = 'product-images'
		and (
			(
				(storage.foldername(name))[1] = (select auth.uid())::text
				and (select public.is_store_owner())
			)
			or exists (
				select 1
				from public.products as product
				cross join lateral jsonb_array_elements(product.images) as image(value)
				where product.status = 'published'
					and image.value ->> 'path' = objects.name
			)
		)
	);

drop policy if exists "Owner can upload product image objects" on storage.objects;
create policy "Owner can upload product image objects"
	on storage.objects for insert to authenticated
	with check (
		bucket_id = 'product-images'
		and (storage.foldername(name))[1] = (select auth.uid())::text
		and (select public.is_store_owner())
	);

drop policy if exists "Owner can update product image objects" on storage.objects;
create policy "Owner can update product image objects"
	on storage.objects for update to authenticated
	using (
		bucket_id = 'product-images'
		and (storage.foldername(name))[1] = (select auth.uid())::text
		and (select public.is_store_owner())
	)
	with check (
		bucket_id = 'product-images'
		and (storage.foldername(name))[1] = (select auth.uid())::text
		and (select public.is_store_owner())
	);

drop policy if exists "Owner can delete product image objects" on storage.objects;
create policy "Owner can delete product image objects"
	on storage.objects for delete to authenticated
	using (
		bucket_id = 'product-images'
		and (storage.foldername(name))[1] = (select auth.uid())::text
		and (select public.is_store_owner())
	);

-- After creating the owner in Supabase Auth, replace the UUID and run:
-- insert into public.store_settings (id, owner_user_id)
-- values (true, '00000000-0000-0000-0000-000000000000')
-- on conflict (id) do update set owner_user_id = excluded.owner_user_id;
