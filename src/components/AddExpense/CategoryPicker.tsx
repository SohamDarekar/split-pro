import { CATEGORIES } from '~/lib/category';
import { useTranslation } from 'next-i18next';
import { ChevronDown } from 'lucide-react';

import { Button } from '../ui/button';
import { CategoryIcon } from '../ui/categoryIcons';
import { AppDrawer, AppDrawerClose } from '../ui/drawer';

export const CategoryPicker: React.FC<{
  category: string;
  onCategoryPick: (category: string) => void;
}> = ({ category, onCategoryPick }) => {
  const { t } = useTranslation('categories');

  const section = Object.entries(CATEGORIES).find(([name, items]) =>
    items.some((key: string) => ('other' === key ? name : key) === category),
  )?.[0];
  const categoryLabel = section
    ? t(`categories_list.${section}.items.${section === category ? 'other' : category}`)
    : category;

  const trigger = (
    <div className="bg-muted/60 hover:bg-muted relative flex h-12 cursor-pointer items-center gap-1.5 rounded-xl border border-transparent px-3.5 text-sm transition-colors duration-150">
      <CategoryIcon category={category} size={16} className="shrink-0" />
      <span className="max-w-[90px] truncate">{categoryLabel}</span>
      <ChevronDown size={14} className="text-muted-foreground shrink-0" />
      <span className="absolute -top-1 -right-1 text-xs text-red-500">*</span>
    </div>
  );

  return (
    <AppDrawer trigger={trigger} title={t('title')} className="h-[70vh]" shouldCloseOnAction>
      {Object.entries(CATEGORIES).map(([categoryName, categoryItems]) => (
        <div key={categoryName} className="mb-8">
          <h3 className="mb-4 text-lg font-semibold">
            {t(`categories_list.${categoryName}.name`)}
          </h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(75px,1fr))] gap-4">
            {categoryItems.map((key: string) => (
              <AppDrawerClose key={key} asChild>
                <Button
                  variant="ghost"
                  className="flex h-[75px] w-[75px] flex-col items-center justify-start gap-1 justify-self-center py-3 text-center"
                  onClick={() => onCategoryPick('other' === key ? categoryName : key)}
                >
                  <span className="block flex-shrink-0 text-2xl">
                    <CategoryIcon category={key === 'other' ? categoryName : key} />
                  </span>
                  <span className="block text-xs text-wrap">
                    {t(`categories_list.${categoryName}.items.${key}`, { ns: 'categories' })}
                  </span>
                </Button>
              </AppDrawerClose>
            ))}
          </div>
        </div>
      ))}
    </AppDrawer>
  );
};
