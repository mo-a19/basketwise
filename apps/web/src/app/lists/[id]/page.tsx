import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ListEditor } from '@/components/my-lists';
import { getUser, read } from '@/lib/server';
import type { SavedList } from '@/lib/types';

export const metadata: Metadata = { title: 'Shopping list' };

export default async function ListPage({ params }: { params: Promise<{ id: string }> }) {
  const id = encodeURIComponent((await params).id);
  if (!(await getUser())) redirect(`/login?next=/lists/${id}`);
  const list = await read<SavedList>(`/lists/${id}`);
  if (!list) notFound();
  return <ListEditor key={list.id} initial={list} />;
}