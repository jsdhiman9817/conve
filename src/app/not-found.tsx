import Link from "next/link";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="card max-w-md p-6">
        <h1 className="text-lg font-medium text-[var(--text-primary)]">Page not found</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          The page you requested does not exist.
        </p>
        <Link href="/" className="btn-primary mt-4">
          Back to overview
        </Link>
      </div>
    </div>
  );
}
