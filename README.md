# pi-deepseek-search

Minimal [DeepSeek Search & Fetch API](https://api-docs.deepseek.com/guides/search/) tools for Pi.

| Tool              | Parameters                         |
| ----------------- | ---------------------------------- |
| `deepseek_search` | `query`, `count?`, `need_content?` |
| `deepseek_fetch`  | `url`                              |

The API key comes from Pi's standard credential resolution for the `deepseek` provider. Log in with:

```bash
pi auth login deepseek --api-key
```

## Install

```bash
pi install git:github.com/realshw/pi-deepseek-search
# or try it without installing
pi -e git:github.com/realshw/pi-deepseek-search
```
