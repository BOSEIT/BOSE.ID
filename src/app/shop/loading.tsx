import ProductCardSkeleton from '@/components/ProductCardSkeleton';

export default function ShopLoading() {
  return (
    <div className="min-h-screen bg-white">
      {/* Header placeholder */}
      <div className="h-16 bg-white border-b border-gray-100 animate-pulse" />

      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-10 py-10">
        {/* Category title skeleton */}
        <div className="h-8 w-48 bg-gray-200 rounded animate-pulse mb-8" />

        <div className="flex gap-8">
          {/* Filter sidebar skeleton */}
          <div className="hidden md:flex flex-col gap-4 w-[220px] shrink-0">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="animate-pulse">
                <div className="h-4 w-20 bg-gray-200 rounded mb-3" />
                <div className="flex flex-col gap-2">
                  {[1, 2, 3].map((j) => (
                    <div key={j} className="h-4 w-32 bg-gray-100 rounded" />
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Product grid skeleton */}
          <div className="flex-1 grid grid-cols-2 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <ProductCardSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
