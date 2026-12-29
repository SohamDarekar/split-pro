import { api } from '~/utils/api';

/** Loaded once when the app opens, so pages that need these settings open without waiting for them. */
export const useAppSettings = () =>
  api.user.getAppSettings.useQuery(undefined, {
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  }).data;
