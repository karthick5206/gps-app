-- Tracker push notifications: the phone's Expo push token on its Device.
ALTER TABLE "Device" ADD COLUMN "pushToken" TEXT;
ALTER TABLE "Device" ADD COLUMN "pushTokenAt" TIMESTAMPTZ(3);
CREATE INDEX "Device_pushToken_idx" ON "Device"("pushToken");
