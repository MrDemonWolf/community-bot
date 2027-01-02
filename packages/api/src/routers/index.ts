import { router } from "../index";
import { settingsRouter } from "./settings";
import { accessRouter } from "./access";
import { featuresRouter } from "./features";
import { rewardsRouter } from "./rewards";
import { profileRouter } from "./profile";
import { twitchChatRouter } from "./twitch-chat";
import { targetsRouter } from "./targets";

export const appRouter = router({ settings: settingsRouter, access: accessRouter, features: featuresRouter, rewards: rewardsRouter, profile: profileRouter, twitchChat: twitchChatRouter, targets: targetsRouter });
export type AppRouter = typeof appRouter;
