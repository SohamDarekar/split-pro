import {
  ListBulletIcon as SolidListBulletIcon,
  PlusCircleIcon as SolidPlusCircleIcon,
  ChartPieIcon as SolidScaleIcon,
  UserCircleIcon as SolidUserCircleIcon,
  UserGroupIcon as SolidUserGroupIcon,
} from '@heroicons/react/24/solid';
import { clsx } from 'clsx';
import { type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import React, { useEffect, useState } from 'react';
import { LoadingSpinner } from '../ui/spinner';

interface MainLayoutProps {
  title?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  header?: React.ReactNode;
  loading?: boolean;
  hideAppBar?: boolean;
}

const MainLayout: React.FC<MainLayoutProps> = ({
  children,
  actions,
  hideAppBar,
  title,
  loading,
}) => {
  const { t } = useTranslation();
  const router = useRouter();
  // Lights up the tapped item straight away, instead of when its page has opened
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const currentPath = openingPath ?? router.pathname;

  useEffect(() => {
    const clear = () => setOpeningPath(null);
    router.events.on('routeChangeComplete', clear);
    router.events.on('routeChangeError', clear);
    return () => {
      router.events.off('routeChangeComplete', clear);
      router.events.off('routeChangeError', clear);
    };
  }, [router.events]);

  return (
    <div className="bg-background h-full w-full">
      <div
        vaul-drawer-wrapper=""
        className={clsx(
          'bg-background mx-auto flex h-full w-full flex-col lg:ml-[max(170px,calc((100%_-_48rem)/2))] lg:max-w-3xl lg:flex-row',
          hideAppBar ? '' : '',
        )}
      >
        <nav className="item-center -ml-[170px] hidden w-[170px] shrink-0 px-4 py-4 lg:flex lg:flex-col lg:gap-2">
          <Link href="/balances" className="mb-8 flex items-center gap-2">
            <span className="text-xl font-medium">
              {t?.('meta.application_name') ?? 'SplitPro'}
            </span>
          </Link>
          <NavItemDesktop
            title={t?.('navigation.balances') ?? 'Balances'}
            Icon={SolidScaleIcon}
            link="/balances"
            currentPath={currentPath}
            onOpen={setOpeningPath}
          />
          <NavItemDesktop
            title={t?.('navigation.groups') ?? 'Groups'}
            Icon={SolidUserGroupIcon}
            link="/groups"
            currentPath={currentPath}
            onOpen={setOpeningPath}
          />
          <NavItemDesktop
            title={t?.('navigation.add_expense') ?? 'Add Expense'}
            Icon={SolidPlusCircleIcon}
            link="/add"
            currentPath={currentPath}
            onOpen={setOpeningPath}
          />
          <NavItemDesktop
            title={t?.('navigation.activity') ?? 'Activity'}
            Icon={SolidListBulletIcon}
            link="/activity"
            currentPath={currentPath}
            onOpen={setOpeningPath}
          />
          <NavItemDesktop
            title={t?.('navigation.account') ?? 'Account'}
            Icon={SolidUserCircleIcon}
            link="/account"
            currentPath={currentPath}
            onOpen={setOpeningPath}
          />
        </nav>
        <div
          className="w-full overflow-auto lg:border-x lg:border-gray-900 lg:px-6"
          id="mainlayout"
        >
          {title ? (
            <div className="mb-2 flex items-center justify-between px-4 py-4">
              <div className="text-3xl font-bold text-gray-200">{title}</div>
              {actions}
            </div>
          ) : null}
          <div className="px-4">
            {loading ? (
              <div className="mt-10 flex justify-center">
                <LoadingSpinner className="text-primary" />
              </div>
            ) : (
              children
            )}
          </div>
          {/* Scroll room for the fixed navigation bar below */}
          <div className="h-28 lg:h-0" />
        </div>
      </div>

      {/* With the padding of each item, pb-4 is enough to clear the iPhone home indicator. Adding
          env(safe-area-inset-bottom) as well leaves a large gap. */}
      <nav className="bg-background fixed bottom-0 z-40 flex w-full justify-between border-t px-2 pb-4 lg:hidden">
        <NavItem
          title={t?.('navigation.balances') ?? 'Balances'}
          Icon={SolidScaleIcon}
          link="/balances"
          currentPath={currentPath}
          onOpen={setOpeningPath}
        />
        <NavItem
          title={t?.('navigation.groups') ?? 'Groups'}
          Icon={SolidUserGroupIcon}
          link="/groups"
          currentPath={currentPath}
          onOpen={setOpeningPath}
        />
        <NavItem
          title={t?.('navigation.add') ?? 'Add'}
          Icon={SolidPlusCircleIcon}
          link="/add"
          currentPath={currentPath}
          onOpen={setOpeningPath}
        />
        <NavItem
          title={t?.('navigation.activity') ?? 'Activity'}
          Icon={SolidListBulletIcon}
          link="/activity"
          currentPath={currentPath}
          onOpen={setOpeningPath}
        />
        <NavItem
          title={t?.('navigation.account') ?? 'Account'}
          Icon={SolidUserCircleIcon}
          link="/account"
          currentPath={currentPath}
          onOpen={setOpeningPath}
        />
      </nav>
    </div>
  );
};

interface NavItemProps {
  title: string;
  Icon: LucideIcon;
  link: string;
  currentPath?: string;
  onOpen: (link: string) => void;
}

const NavItem: React.FC<NavItemProps> = ({ title, Icon, link, currentPath, onOpen }) => {
  const isActive = currentPath?.startsWith(link);

  return (
    <Link
      href={link}
      onNavigate={() => onOpen(link)}
      className={clsx('flex w-32 flex-col items-center justify-between gap-2 py-4')}
    >
      <Icon className={clsx('h-7 w-7', isActive ? 'text-primary' : 'text-gray-600')} />
      <span className={clsx('text-xs', isActive ? 'text-primary font-medium' : 'text-gray-500')}>
        {title}
      </span>
    </Link>
  );
};

const NavItemDesktop: React.FC<NavItemProps> = ({ title, Icon, link, currentPath, onOpen }) => {
  const isActive = currentPath?.startsWith(link);

  return (
    <Link
      href={link}
      onNavigate={() => onOpen(link)}
      className={clsx('flex w-[150px] items-center gap-2 py-4')}
    >
      <Icon className={clsx('h-7 w-7', isActive ? 'text-primary' : 'text-gray-600')} />
      <span className={clsx('capitalize', isActive ? 'text-primary font-medium' : 'text-gray-500')}>
        {title}
      </span>
    </Link>
  );
};
export default MainLayout;
