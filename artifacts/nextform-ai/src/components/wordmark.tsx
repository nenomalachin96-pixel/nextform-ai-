export function Wordmark({ size = 'md' }: { size?: 'md' | 'xl' }) {
  return (
    <span className={'font-extrabold tracking-[0.14em] ' + (size === 'xl' ? 'text-5xl md:text-7xl' : 'text-lg')}>
      NEXTFORM <span className="text-primary">AI</span>
    </span>
  );
}
