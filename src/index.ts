import { Plugin } from "@opencode/plugin"
import { VoiceInputRpc, type VoiceInputRequest } from "./rpc"
import { parseSettings } from "./settings"
import { transcribe, VoiceInputError } from "./transcribe"

type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

export default Plugin.define({
  id: "voice-input",
  async setup(ctx: PluginContext) {
    const settings = parseSettings(ctx.options)

    const registration = await ctx.rpc.register(VoiceInputRpc, {
      settings: async () => ({
        keybind: settings.keybind,
        maxSeconds: settings.maxSeconds,
      }),
      transcribe: async (raw, context) => {
        const input = raw as VoiceInputRequest
        try {
          return await transcribe(ctx, input, settings, context.signal)
        } catch (error) {
          if (error instanceof VoiceInputError) {
            return context.error(error.kind, error.message, { message: error.message })
          }
          throw error
        }
      },
    })

    return () => registration.dispose()
  },
})
