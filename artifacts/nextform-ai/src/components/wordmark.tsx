import { Logo3D } from '@/components/logo-3d';

export function Wordmark({ size = 'md' }: { size?: 'md' | 'xl' }) {
  const xl = size === 'xl';
  return (
    <span className="inline-flex items-center gap-2.5">
      <Logo3D size={xl ? 72 : 34} depth={xl ? 8 : 5} />
      <span className={'font-extrabold tracking-[0.14em] ' + (xl ? 'text-5xl md:text-7xl' : 'text-lg')}>
        <span className="text-white">NEXT</span>
        <span className="bg-gradient-to-r from-[#06D8F8] to-[#2F7BF5] bg-clip-text text-transparent">FORM</span>
        <span className="ml-1.5 text-primary">AI</span>
      </span>
    </span>
  );
}
