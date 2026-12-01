import React, { useEffect, useState } from 'react';
import { PackageSearch } from 'lucide-react';

interface LostFoundItemImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  fallback?: React.ReactNode;
}

/**
 * Renders a Lost & Found item image reliably across both hosted URLs (e.g. ImgBB)
 * and inline data URLs stored in Firestore.
 *
 * - Never sends `data:` or `blob:` URLs through `images.weserv.nl` (which rejects them with HTTP 400).
 * - Loads `http(s)` URLs directly first, falling back once to `images.weserv.nl` if direct load fails,
 *   then to an inline fallback icon/message if both fail.
 */
export default function LostFoundItemImage({
  src,
  alt,
  className = 'w-full h-full object-cover',
  loading = 'lazy',
  fallback,
}: LostFoundItemImageProps) {
  const [stage, setStage] = useState<'direct' | 'proxy' | 'failed'>('direct');

  useEffect(() => {
    setStage('direct');
  }, [src]);

  const trimmed = src?.trim() || '';
  const isHttp = /^https?:\/\//i.test(trimmed);
  const isAlreadyProxy = /^https?:\/\/images\.weserv\.nl\//i.test(trimmed);

  if (!trimmed || stage === 'failed') {
    if (fallback) return <>{fallback}</>;
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-slate-100 text-slate-400">
        <PackageSearch className="w-8 h-8 opacity-60" />
        <span className="text-xs font-bold uppercase tracking-wider">Photo Unavailable</span>
      </div>
    );
  }

  const resolvedSrc =
    stage === 'proxy' && isHttp && !isAlreadyProxy
      ? `https://images.weserv.nl/?url=${encodeURIComponent(trimmed)}`
      : trimmed;

  const handleError = () => {
    if (stage === 'direct' && isHttp && !isAlreadyProxy) {
      setStage('proxy');
    } else {
      setStage('failed');
    }
  };

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      className={className}
      loading={loading}
      onError={handleError}
    />
  );
}
