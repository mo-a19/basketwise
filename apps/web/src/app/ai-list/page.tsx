import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AiList } from '@/components/ai-list';
import { getCatalogue } from '@/lib/server';

export const metadata: Metadata = { title: 'AI shopping list' };

export default async function AiListPage() {
  if (!(await getCatalogue()).aiList) notFound();
  return (
    <div className="grid gap-6">
      <div className="max-w-prose">
        <h1>AI shopping list</h1>
        <p className="mt-3 text-lg text-muted">Type a list or a meal. We find the products, you check them, then compare the total.</p>
      </div>
      <AiList />
    </div>
  );
}
