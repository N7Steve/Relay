# The Lucide icon library Relay offers (lucide-static, the version Relay web
# ships) on top of what lucide-rails bundles for the classic interface.
#
# - config/lucide_icons.txt lists every lucide-static name; web/tools/icons.mjs
#   writes it, so it only changes when web/package.json updates lucide-static.
# - lucide-rails (Lucide 0.562) still knows older names and aliases that
#   existing records store ("home", "pie-chart", "bar-chart-3"…), so those stay
#   valid too.
# - Classic views render names lucide-rails lacks from the geometry the web
#   build ships (web/dist/browser/icons/lucide/icon-nodes.json); see
#   ApplicationHelper#icon.
module LucideIcons
  NAMES_PATH = Rails.root.join("config/lucide_icons.txt")
  SHAPES = %w[path circle ellipse rect line polyline polygon].freeze

  module_function

  def names
    @names ||= Set.new(library_names + lucide_rails_names).freeze
  end

  def known?(name)
    name.is_a?(String) && names.include?(name)
  end

  # Inner SVG markup for a library icon lucide-rails does not bundle, or nil
  # when the web build (and so its geometry) is not available.
  def svg_body(name)
    nodes = library_nodes[name.to_s]
    return unless nodes

    nodes.filter_map do |tag, attributes|
      next unless SHAPES.include?(tag) && attributes.is_a?(Hash)

      attrs = attributes.map { |key, value| %(#{ERB::Util.html_escape(key)}="#{ERB::Util.html_escape(value)}") }
      "<#{tag} #{attrs.join(' ')}/>"
    end.join
  end

  def library_names
    NAMES_PATH.readlines(chomp: true).reject { |line| line.blank? || line.start_with?("#") }
  end

  def lucide_rails_names
    LucideRails::IconProvider.memory.keys
  rescue StandardError
    []
  end

  def library_nodes
    @library_nodes ||= begin
      root = ENV.fetch("RELAY_WEB_ROOT") { Rails.root.join("web/dist/browser").to_s }
      file = File.join(root, "icons/lucide/icon-nodes.json")
      File.file?(file) ? JSON.parse(File.read(file)) : {}
    rescue JSON::ParserError
      {}
    end
  end
end
