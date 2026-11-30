# frozen_string_literal: true

# Help pages for the Relay web app, like classic Settings::GuidesController
# and PagesController#changelog: the onboarding guide rendered from
# docs/onboarding/guide.md and the latest release notes from GitHub.
class Api::V1::HelpController < Api::V1::BaseController
  before_action -> { authorize_scope!(:read) }

  def guide
    markdown = Redcarpet::Markdown.new(Redcarpet::Render::HTML, autolink: true, tables: true, fenced_code_blocks: true, strikethrough: true, superscript: true)
    source = File.read(Rails.root.join("docs/onboarding/guide.md"))
    source = source.gsub(/src="assets\/([^"]+)"/) { %(src="#{helpers.asset_path(Regexp.last_match(1))}") }
    render_json({ html: markdown.render(source) })
  end

  # Release notes HTML comes from GitHub's Markdown renderer (cached by the provider).
  def changelog
    notes = Provider::Registry.get_provider(:github)&.fetch_latest_release_notes
    return render_json({ available: false, url: "https://github.com/N7Steve/Relay/releases" }) if notes.nil?

    render_json({ available: true, name: notes[:name], username: notes[:username], avatar: notes[:avatar],
      published_at: notes[:published_at], body_html: notes[:body], url: "https://github.com/N7Steve/Relay/releases" })
  end
end
