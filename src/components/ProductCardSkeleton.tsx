export default function ProductCardSkeleton() {
  return (
    <div className="bg-white border border-gray-100 rounded-3xl overflow-hidden flex flex-col animate-pulse">
      {/* Image area */}
      <div className="relative aspect-square bg-gray-100" />

      {/* Content */}
      <div className="p-5 flex flex-col gap-3 flex-1">
        {/* Rating bar */}
        <div className="h-3 w-24 bg-gray-200 rounded" />
        {/* Product name */}
        <div className="h-5 w-3/4 bg-gray-200 rounded" />
        <div className="h-4 w-1/2 bg-gray-200 rounded" />
        {/* Color chips */}
        <div className="flex gap-2 mt-1">
          <div className="w-5 h-5 rounded-full bg-gray-200" />
          <div className="w-5 h-5 rounded-full bg-gray-200" />
          <div className="w-5 h-5 rounded-full bg-gray-200" />
        </div>
        {/* Price + button */}
        <div className="flex items-center justify-between mt-auto pt-2">
          <div className="h-6 w-28 bg-gray-200 rounded" />
          <div className="h-9 w-28 bg-gray-200 rounded-none" />
        </div>
      </div>
    </div>
  );
}
