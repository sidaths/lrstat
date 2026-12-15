import { Github } from 'lucide-react';

export function Footer() {
  return (
    <footer className="app-footer">
      <p>
        LRStat is made with ❤️‍🔥 and ☕️ in 🇬🇧,{' '}
        <span>
          and lives in{' '}
          <a
            href="https://github.com/sidaths/lrstat"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Source on GitHub (opens in a new tab)"
            title="Source on GitHub"
          >
            <Github size={17} aria-hidden="true" />
          </a>
        </span>
      </p>
    </footer>
  );
}
