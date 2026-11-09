export default function GlobalLoading() {
  return (
    <div className="fixed inset-0 z-[100] bg-white pt-24 px-4 md:px-12 w-full min-h-screen">
      <div className="max-w-[1440px] mx-auto animate-pulse">
        {/* Skeleton Header/Hero */}
        <div className="w-full h-8 md:h-12 bg-gray-100 rounded-lg mb-8 max-w-sm"></div>
        <div className="w-full h-[40vh] bg-gray-100 rounded-[32px] mb-12"></div>
        
        {/* Skeleton Product Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="w-full flex flex-col">
              <div className="w-full aspect-square bg-gray-100 rounded-2xl mb-4"></div>
              <div className="w-3/4 h-5 bg-gray-100 rounded mb-2"></div>
              <div className="w-1/2 h-4 bg-gray-100 rounded"></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}