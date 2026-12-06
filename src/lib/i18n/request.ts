import { getRequestConfig } from "next-intl/server";
import { getLocale } from "./locale";
import { APP_TIME_ZONE } from "./time-zone";

export default getRequestConfig(async () => {
  const locale = await getLocale();
  const messages = (await import(`../../messages/${locale}.json`)).default;
  return {
    locale,
    messages,
    timeZone: APP_TIME_ZONE,
    now: new Date(),
  };
});
