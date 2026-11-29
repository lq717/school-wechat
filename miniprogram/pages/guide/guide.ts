import { navigate, routes } from '../../utils/navigation'
Component({ data: { routes }, methods: { go(event: WechatMiniprogram.TouchEvent) {
      const url: unknown = event.currentTarget.dataset.url
      if (typeof url === 'string') navigate(url)
    } } })

