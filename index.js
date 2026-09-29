/**
 * DeepSeek Harness 插件 - Jay 自定义数据查询工具
 * 功能入口文件
 */

module.exports = {
  /**
   * 数据查询工具函数
   * 函数名必须与 package.json 中 tools.name 完全一致：jay_data_query
   * @param {Object} params - 工具入参
   * @param {string} params.query - 查询关键词
   * @returns {Promise<Object>} 查询结果对象
   */
  async jay_data_query({ query }) {
    // ======================
    // 在此替换为你的实际查询逻辑
    // 例如：数据库查询、API 调用、本地文件检索等
    // ======================
    const queryResult = {
      status: "success",
      queryKeyword: query,
      queryTime: new Date().toLocaleString("zh-CN"),
      dataList: [
        `匹配结果1：与「${query}」相关的基础信息`,
        `匹配结果2：与「${query}」相关的详细数据`,
        `匹配结果3：与「${query}」相关的扩展内容`
      ]
    };

    // 返回格式要求：返回一个对象，内容会被 AI 读取并处理
    return {
      result: queryResult,
      summary: `数据查询完成，针对「${query}」共检索到 3 条匹配结果`
    };
  }
};
